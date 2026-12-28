'use strict';

const { expect } = require('chai');
const { instanceObjects } = require('../io-package.json');

describe('instanceObjects', () => {
	const byId = new Map(instanceObjects.map(obj => [obj._id, obj]));

	it('contains the channel above the state auth.refreshToken', () => {
		// main.js creates the state itself, js-controller creates the channel before onReady
		expect(byId.get('auth')).to.have.property('type', 'channel');
	});

	it('lists every parent object before its children', () => {
		const ids = instanceObjects.map(obj => obj._id);
		for (const id of ids.filter(id => id.includes('.'))) {
			const parent = id.slice(0, id.lastIndexOf('.'));
			expect(ids.indexOf(parent), `parent of ${id}`).to.be.within(0, ids.indexOf(id) - 1);
		}
	});
});
