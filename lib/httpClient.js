'use strict';

/**
 * Small HTTP client on Node's built-in fetch.
 *
 * It keeps the response and error shape the adapter used with axios
 * (`resp.data`, `resp.status`, `resp.headers`, `err.response.status`, `err.code`),
 * so callers, the error classification in main.js and existing tests keep working.
 */

/** Node's fetch only honours proxy variables with NODE_USE_ENV_PROXY (axios did so by default). */
let proxyWarned = false;

/**
 * Error thrown for HTTP error statuses, timeouts and network failures.
 */
class HttpError extends Error {
	/**
	 * @param {string} message - error message (axios compatible wording)
	 * @param {{code?: string, response?: HttpResponse, cause?: unknown}} [details] - error details
	 */
	constructor(message, details = {}) {
		super(message, details.cause !== undefined ? { cause: details.cause } : undefined);
		this.name = 'HttpError';
		/** @type {string | undefined} */
		this.code = details.code;
		/** @type {HttpResponse | undefined} */
		this.response = details.response;
		/** @type {number | undefined} */
		this.status = details.response?.status;
	}
}

/**
 * @typedef {object} HttpResponse
 * @property {number} status - HTTP status code
 * @property {string} statusText - HTTP status text
 * @property {Record<string, any>} headers - lower-case header names; `set-cookie` is an array
 * @property {any} data - parsed JSON, or the body text if it is not JSON
 */

/**
 * @typedef {object} HttpRequestConfig
 * @property {string} url - absolute URL
 * @property {string} [method] - HTTP method (default GET)
 * @property {Record<string, any>} [params] - query parameters (null/undefined values are skipped)
 * @property {any} [data] - body: objects are sent as JSON, strings and URLSearchParams as they are
 * @property {Record<string, any>} [headers] - request headers (undefined values are skipped)
 * @property {number} [timeout] - timeout in ms for the whole request including the body
 * @property {number} [maxRedirects] - 0 returns redirects instead of following them
 * @property {(status: number) => boolean} [validateStatus] - which statuses resolve (default 2xx)
 */

/**
 * @param {string} url - base URL
 * @param {Record<string, any> | undefined} params - query parameters
 * @returns {string} URL with query string
 */
function buildUrl(url, params) {
	if (!params) {
		return url;
	}
	const u = new URL(url);
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined && value !== null) {
			u.searchParams.append(key, String(value));
		}
	}
	return u.toString();
}

/**
 * @param {Headers} headers - fetch response headers
 * @returns {Record<string, any>} plain header object
 */
function headersToObject(headers) {
	/** @type {Record<string, any>} */
	const out = {};
	headers.forEach((value, key) => {
		out[key] = value;
	});
	const cookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
	if (cookies.length) {
		out['set-cookie'] = cookies;
	}
	return out;
}

/**
 * Parses a body like axios did: JSON if possible, otherwise the text itself.
 *
 * @param {string} text - response body
 * @returns {any} parsed body
 */
function parseBody(text) {
	if (!text) {
		return '';
	}
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

/**
 * Turns fetch failures into errors whose message and code name the real cause
 * (e.g. "getaddrinfo ENOTFOUND host"), which "fetch failed" alone would hide.
 *
 * @param {any} err - error thrown by fetch or while reading the body
 * @param {number} timeout - configured timeout in ms
 * @returns {HttpError} normalized error
 */
function toNetworkError(err, timeout) {
	if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
		return new HttpError(`timeout of ${timeout}ms exceeded`, { code: 'ETIMEDOUT', cause: err });
	}
	const cause = err?.cause;
	const inner = cause?.errors?.[0];
	const message = cause?.message || inner?.message || err?.message || String(err);
	const code = cause?.code || inner?.code || err?.code;
	return new HttpError(message, { code, cause: err });
}

/**
 * @param {Record<string, any>} [log] - logger for the one-time proxy warning
 */
function warnIfProxyIgnored(log) {
	if (proxyWarned || !log) {
		return;
	}
	const env = process.env;
	const proxy = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy;
	if (proxy && env.NODE_USE_ENV_PROXY !== '1') {
		proxyWarned = true;
		log.warn(
			'A proxy is set in HTTP(S)_PROXY, but Node.js uses it only with NODE_USE_ENV_PROXY=1 (Node.js 22.21+ / 24+). Without it, requests go out directly.',
		);
	}
}

/**
 * Creates a client with axios-like `request`, `get`, `post`, `put` and `delete`.
 *
 * @param {{timeout?: number, headers?: Record<string, any>, log?: Record<string, any>, fetch?: typeof fetch}} [defaults] - defaults for every request; `fetch` is injectable for tests
 */
function createHttpClient(defaults = {}) {
	warnIfProxyIgnored(defaults.log);

	/**
	 * @param {HttpRequestConfig} config - request
	 * @returns {Promise<HttpResponse>} response
	 */
	async function request(config) {
		const method = (config.method || 'GET').toUpperCase();
		const timeout = config.timeout ?? defaults.timeout ?? 0;

		/** @type {Record<string, string>} */
		const headers = {};
		for (const [key, value] of Object.entries({ ...defaults.headers, ...config.headers })) {
			if (value !== undefined && value !== null) {
				headers[key] = String(value);
			}
		}
		const hasHeader = name => Object.keys(headers).some(k => k.toLowerCase() === name);

		let body;
		const data = config.data;
		if (data !== undefined && data !== null) {
			if (typeof data === 'string' || data instanceof URLSearchParams || data instanceof Uint8Array) {
				body = data;
			} else {
				body = JSON.stringify(data);
				if (!hasHeader('content-type')) {
					headers['Content-Type'] = 'application/json';
				}
			}
		}
		if (!hasHeader('accept')) {
			headers.Accept = 'application/json, text/plain, */*';
		}

		const fetchFn = defaults.fetch || globalThis.fetch;
		let response;
		try {
			const res = await fetchFn(buildUrl(config.url, config.params), {
				method,
				headers,
				body,
				redirect: config.maxRedirects === 0 ? 'manual' : 'follow',
				signal: timeout > 0 ? AbortSignal.timeout(timeout) : undefined,
			});
			response = {
				status: res.status,
				statusText: res.statusText,
				headers: headersToObject(res.headers),
				data: parseBody(await res.text()),
			};
		} catch (err) {
			throw toNetworkError(err, timeout);
		}

		const validateStatus = config.validateStatus || (status => status >= 200 && status < 300);
		if (!validateStatus(response.status)) {
			throw new HttpError(`Request failed with status code ${response.status}`, {
				code: response.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
				response,
			});
		}
		return response;
	}

	return {
		request,
		/**
		 * @param {string} url - URL
		 * @param {Omit<HttpRequestConfig, 'url' | 'method'>} [config] - options
		 */
		get: (url, config = {}) => request({ ...config, url, method: 'GET' }),
		/**
		 * @param {string} url - URL
		 * @param {Omit<HttpRequestConfig, 'url' | 'method'>} [config] - options
		 */
		delete: (url, config = {}) => request({ ...config, url, method: 'DELETE' }),
		/**
		 * @param {string} url - URL
		 * @param {any} data - body
		 * @param {Omit<HttpRequestConfig, 'url' | 'method' | 'data'>} [config] - options
		 */
		post: (url, data, config = {}) => request({ ...config, url, data, method: 'POST' }),
		/**
		 * @param {string} url - URL
		 * @param {any} data - body
		 * @param {Omit<HttpRequestConfig, 'url' | 'method' | 'data'>} [config] - options
		 */
		put: (url, data, config = {}) => request({ ...config, url, data, method: 'PUT' }),
	};
}

module.exports = { createHttpClient, HttpError };
