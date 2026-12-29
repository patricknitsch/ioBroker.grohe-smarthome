import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import sensor
from esphome.const import (
    CONF_ID,
    CONF_PRESSURE,
    CONF_TEMPERATURE,
    DEVICE_CLASS_PRESSURE,
    DEVICE_CLASS_TEMPERATURE,
    STATE_CLASS_MEASUREMENT,
    UNIT_CELSIUS,
    UNIT_MINUTE,
    ICON_TIMER,
)
from . import grohe_ns, GroheSenseGuard, CONF_GROHE_ID

UNIT_BAR = "bar"
UNIT_LITRE = "L"

CONF_WITHDRAWAL_LIMIT = "withdrawal_limit"
CONF_SPRINKLER_START = "sprinkler_start_time"
CONF_SPRINKLER_STOP  = "sprinkler_stop_time"

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(CONF_GROHE_ID): cv.use_id(GroheSenseGuard),
        cv.Optional(CONF_PRESSURE): sensor.sensor_schema(
            unit_of_measurement=UNIT_BAR,
            device_class=DEVICE_CLASS_PRESSURE,
            state_class=STATE_CLASS_MEASUREMENT,
            accuracy_decimals=1,
        ),
        cv.Optional(CONF_TEMPERATURE): sensor.sensor_schema(
            unit_of_measurement=UNIT_CELSIUS,
            device_class=DEVICE_CLASS_TEMPERATURE,
            state_class=STATE_CLASS_MEASUREMENT,
            accuracy_decimals=1,
        ),
        cv.Optional(CONF_WITHDRAWAL_LIMIT): sensor.sensor_schema(
            unit_of_measurement=UNIT_LITRE,
            accuracy_decimals=0,
        ),
        cv.Optional(CONF_SPRINKLER_START): sensor.sensor_schema(
            unit_of_measurement=UNIT_MINUTE,
            icon=ICON_TIMER,
            accuracy_decimals=0,
        ),
        cv.Optional(CONF_SPRINKLER_STOP): sensor.sensor_schema(
            unit_of_measurement=UNIT_MINUTE,
            icon=ICON_TIMER,
            accuracy_decimals=0,
        ),
    }
)


async def to_code(config):
    hub = await cg.get_variable(config[CONF_GROHE_ID])
    for key in (CONF_PRESSURE, CONF_TEMPERATURE, CONF_WITHDRAWAL_LIMIT):
        if key in config:
            sens = await sensor.new_sensor(config[key])
            cg.add(getattr(hub, f"set_{key}")(sens))
    if CONF_SPRINKLER_START in config:
        sens = await sensor.new_sensor(config[CONF_SPRINKLER_START])
        cg.add(hub.set_sprinkler_start(sens))
    if CONF_SPRINKLER_STOP in config:
        sens = await sensor.new_sensor(config[CONF_SPRINKLER_STOP])
        cg.add(hub.set_sprinkler_stop(sens))
