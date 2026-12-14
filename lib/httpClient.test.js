'use strict';

const { expect } = require('chai');
const http = require('node:http');
const { createHttpClient, HttpError } = require('./httpClient');
const GroheAuth = require('./auth');

/**
 * Starts a loopback server that answers with the given handler.
 *
 * @param {(req: http.IncomingMessage, body: string, res: http.ServerResponse) => void} handler - request handler
 * @returns {Promise<{base: string, close: () => Promise<void>}>} server base URL and close function
 */
function startServer(handler) {
	return new Promise(resolve => {
		const server = http.createServer((req, res) => {
			let body = '';
			req.on('data', chunk => (body += chunk));
			req.on('end', () => handler(req, body, res));
		});
		server.listen(0, '127.0.0.1', () => {
			const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
			resolve({
				base: `http://127.0.0.1:${port}`,
				close: () =>
					new Promise(done => {
						server.closeAllConnections();
						server.close(() => done());
					}),
			});
		});
	});
}

/**
 * Captures a rejection so its properties can be checked.
 *
 * @param {Promise<unknown>} promise - promise expected to reject
 * @returns {Promise<any>} the rejection reason
 */
async function rejection(promise) {
	try {
		await promise;
	} catch (err) {
		return err;
	}
	throw new Error('expected a rejection');
}

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };

describe('httpClient', () => {
	let srv;
	let seen;

	beforeEach(async () => {
		seen = [];
		srv = await startServer((req, body, res) => {
			const url = req.url || '';
			seen.push({ method: req.method, url, headers: req.headers, body });
			if (url.startsWith('/json')) {
				res.setHeader('Content-Type', 'application/json');
				res.end(JSON.stringify({ ok: true }));
			} else if (url.startsWith('/text')) {
				res.end('<html>hi</html>');
			} else if (url.startsWith('/redirect')) {
				res.statusCode = 302;
				res.setHeader('Location', '/json');
				res.setHeader('Set-Cookie', ['a=1; Path=/', 'b=2; Path=/']);
				res.end();
			} else if (url.startsWith('/slow')) {
				setTimeout(() => res.end('late'), 500);
			} else if (url.startsWith('/status/')) {
				res.statusCode = Number(url.split('/')[2]);
				res.setHeader('Content-Type', 'application/json');
				res.end(JSON.stringify({ message: 'nope' }));
			} else {
				res.statusCode = 404;
				res.end();
			}
		});
	});

	afterEach(async () => {
		await srv.close();
	});

	it('parses JSON and sends params, headers and a JSON body', async () => {
		const client = createHttpClient();
		const resp = await client.request({
			method: 'PUT',
			url: `${srv.base}/json`,
			params: { pageSize: 50, skip: undefined },
			headers: { Authorization: 'Bearer t', Cookie: undefined },
			data: { snooze_duration: 30 },
		});
		expect(resp.status).to.equal(200);
		expect(resp.data).to.deep.equal({ ok: true });
		expect(seen[0].method).to.equal('PUT');
		expect(seen[0].url).to.equal('/json?pageSize=50');
		expect(seen[0].headers.authorization).to.equal('Bearer t');
		expect(seen[0].headers).to.not.have.property('cookie');
		expect(seen[0].headers['content-type']).to.equal('application/json');
		expect(seen[0].body).to.equal('{"snooze_duration":30}');
	});

	it('sends string bodies as they are', async () => {
		await createHttpClient().post(`${srv.base}/json`, 'username=a&password=b', {
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		});
		expect(seen[0].body).to.equal('username=a&password=b');
		expect(seen[0].headers['content-type']).to.equal('application/x-www-form-urlencoded');
	});

	it('returns non-JSON bodies as text', async () => {
		const resp = await createHttpClient().get(`${srv.base}/text`);
		expect(resp.data).to.equal('<html>hi</html>');
	});

	it('follows redirects by default', async () => {
		const resp = await createHttpClient().get(`${srv.base}/redirect`);
		expect(resp.data).to.deep.equal({ ok: true });
	});

	it('returns redirects with location and all cookies when maxRedirects is 0', async () => {
		const resp = await createHttpClient().get(`${srv.base}/redirect`, {
			maxRedirects: 0,
			validateStatus: () => true,
		});
		expect(resp.status).to.equal(302);
		expect(resp.headers.location).to.equal('/json');
		expect(resp.headers['set-cookie']).to.deep.equal(['a=1; Path=/', 'b=2; Path=/']);
	});

	it('throws an axios-like error with response on error statuses', async () => {
		const err = await rejection(createHttpClient().get(`${srv.base}/status/404`));
		expect(err).to.be.instanceOf(HttpError);
		expect(err.message).to.equal('Request failed with status code 404');
		expect(err.response.status).to.equal(404);
		expect(err.response.data).to.deep.equal({ message: 'nope' });
	});

	it('reports timeouts', async () => {
		const err = await rejection(createHttpClient({ timeout: 50 }).get(`${srv.base}/slow`));
		expect(err.code).to.equal('ETIMEDOUT');
		expect(err.message).to.equal('timeout of 50ms exceeded');
	});

	it('names the network cause instead of "fetch failed"', async () => {
		const base = srv.base;
		await srv.close();
		srv = { close: async () => {} };
		const err = await rejection(createHttpClient().get(`${base}/json`));
		expect(err.code).to.equal('ECONNREFUSED');
		expect(err.message).to.contain('ECONNREFUSED');
		expect(err.response).to.equal(undefined);
	});
});

describe('GroheAuth with httpClient', () => {
	const IDP = 'https://idp2-apigw.cloud.grohe.com';

	it('runs the Keycloak login: redirects, cookies, form POST and ondus:// exchange', async () => {
		const requests = [];
		const fakeFetch = async (url, init = {}) => {
			const u = String(url);
			requests.push({ url: u, method: init.method, headers: init.headers, body: init.body });
			if (u === `${IDP}/v3/iot/oidc/login`) {
				return new Response(null, {
					status: 302,
					headers: [
						['Location', '/auth/realms/idm/login'],
						['Set-Cookie', 'AUTH_SESSION_ID=s1; Path=/'],
					],
				});
			}
			if (u === `${IDP}/auth/realms/idm/login`) {
				return new Response(
					'<html><form action="/auth/realms/idm/authenticate?code=1&amp;tab=2"></form></html>',
					{ status: 200, headers: [['Set-Cookie', 'KC_RESTART=r1; Path=/']] },
				);
			}
			if (u === `${IDP}/auth/realms/idm/authenticate?code=1&tab=2`) {
				return new Response(null, {
					status: 302,
					headers: { Location: 'ondus://idp2-apigw.cloud.grohe.com/v3/iot/oidc/token?code=abc' },
				});
			}
			if (u === `${IDP}/v3/iot/oidc/token?code=abc`) {
				return new Response(JSON.stringify({ access_token: 'acc', refresh_token: 'ref', expires_in: 3600 }));
			}
			return new Response('', { status: 404 });
		};

		const auth = new GroheAuth(silentLog);
		auth.http = createHttpClient({ fetch: fakeFetch });
		const tokens = await auth._doLogin('user@example.com', 'secret');

		expect(tokens).to.deep.equal({ access_token: 'acc', refresh_token: 'ref', expires_in: 3600 });
		const post = requests.find(r => r.method === 'POST');
		expect(post.body).to.equal('username=user%40example.com&password=secret');
		expect(post.headers.Cookie).to.contain('AUTH_SESSION_ID=s1');
		expect(post.headers.Cookie).to.contain('KC_RESTART=r1');
		expect(requests[0].headers).to.not.have.property('Cookie');
	});

	it('refreshes tokens with a JSON POST', async () => {
		/** @type {any} */
		let sent;
		const auth = new GroheAuth(silentLog);
		auth.refreshToken = 'old-refresh';
		auth.http = createHttpClient({
			fetch: async (url, init = {}) => {
				sent = { url: String(url), body: init.body, headers: init.headers };
				return new Response(JSON.stringify({ access_token: 'a2', refresh_token: 'r2', expires_in: 3600 }));
			},
		});
		const result = await auth.refresh();
		expect(result).to.deep.equal({ access_token: 'a2', refresh_token: 'r2' });
		expect(sent.url).to.equal(`${IDP}/v3/iot/oidc/refresh`);
		expect(JSON.parse(sent.body)).to.deep.equal({ refresh_token: 'old-refresh', grant_type: 'refresh_token' });
	});
});
