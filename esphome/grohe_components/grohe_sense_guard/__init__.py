import esphome.codegen as cg
import esphome.config_validation as cv
import esphome.final_validate as fv
from esphome.components import uart
from esphome.const import CONF_ID, CONF_INVERTED, CONF_MODE, CONF_TX_PIN

DEPENDENCIES = ["uart"]
AUTO_LOAD = ["sensor", "binary_sensor", "text_sensor"]

grohe_ns = cg.esphome_ns.namespace("grohe_sense_guard")
GroheSenseGuard = grohe_ns.class_(
    "GroheSenseGuard", cg.Component, uart.UARTDevice
)

CONF_GROHE_ID = "grohe_id"
CONF_WIFI_UART_ID = "wifi_uart_id"

LinkMode = grohe_ns.enum("LinkMode")
MODE_LISTEN = "listen"
MODE_BRIDGE = "bridge"
MODE_INJECT = "inject"
MODES = {
    MODE_LISTEN: LinkMode.LINK_LISTEN,
    MODE_BRIDGE: LinkMode.LINK_BRIDGE,
    MODE_INJECT: LinkMode.LINK_INJECT,
}


def _validate_mode(config):
    mode = config[CONF_MODE]
    # inject: without the line of the WiFi module, own commands could be sent into those of the app
    if mode != MODE_LISTEN and CONF_WIFI_UART_ID not in config:
        raise cv.Invalid(f"mode: {mode} requires {CONF_WIFI_UART_ID}")
    if config.get(CONF_WIFI_UART_ID) == config[uart.CONF_UART_ID]:
        raise cv.Invalid("The MCU and the WiFi module need two different UARTs")
    return config


CONFIG_SCHEMA = cv.All(
    cv.Schema(
        {
            cv.GenerateID(): cv.declare_id(GroheSenseGuard),
            cv.Optional(CONF_MODE, default=MODE_LISTEN): cv.enum(MODES, lower=True),
            cv.Optional(CONF_WIFI_UART_ID): cv.use_id(uart.UARTComponent),
        }
    )
    .extend(uart.UART_DEVICE_SCHEMA)
    .extend(cv.COMPONENT_SCHEMA),
    _validate_mode,
)


def _tx_pin(uart_id):
    full_config = fv.full_config.get()
    path = full_config.get_path_for_id(uart_id)[:-1]
    return full_config.get_config_for_path(path).get(CONF_TX_PIN)


def _final_validate(config):
    mode = config[CONF_MODE]
    uart.final_validate_device_schema(
        "grohe_sense_guard", require_rx=True, require_tx=mode != MODE_LISTEN
    )(config)
    if CONF_WIFI_UART_ID in config:
        uart.final_validate_device_schema(
            "grohe_sense_guard",
            uart_bus=CONF_WIFI_UART_ID,
            require_rx=True,
            require_tx=mode == MODE_BRIDGE,
        )(config)
    if mode == MODE_LISTEN:
        for key in (uart.CONF_UART_ID, CONF_WIFI_UART_ID):
            if key not in config or _tx_pin(config[key]) is None:
                continue
            # An idle UART TX pin drives the line high and blocks the WiFi module, even if nothing is sent.
            raise cv.Invalid(
                "mode: listen must not have a tx_pin: connected in parallel to the WiFi module it "
                "disturbs the communication with the MCU and takes the device offline. "
                "Remove tx_pin (and the wire), or use mode: inject or mode: bridge"
            )
    if mode == MODE_INJECT:
        if not _tx_pin(config[uart.CONF_UART_ID]).get(CONF_INVERTED):
            # The idle level would switch the transistor on and block every command of the WiFi module.
            raise cv.Invalid(
                "mode: inject needs 'inverted: true' for the tx_pin of the MCU, "
                "because it controls a transistor"
            )
        if _tx_pin(config[CONF_WIFI_UART_ID]) is not None:
            raise cv.Invalid(
                "mode: inject must not have a tx_pin for the WiFi module: it is still connected to the MCU"
            )


FINAL_VALIDATE_SCHEMA = _final_validate


async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    await uart.register_uart_device(var, config)
    cg.add(var.set_mode(config[CONF_MODE]))
    if CONF_WIFI_UART_ID in config:
        cg.add(var.set_wifi_uart(await cg.get_variable(config[CONF_WIFI_UART_ID])))
