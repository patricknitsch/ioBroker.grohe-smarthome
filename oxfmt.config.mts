// ioBroker oxfmt configuration, see https://github.com/ioBroker/ox-config
import config from '@iobroker/ox-config/oxfmt.config.mjs';

export default {
	...config,
	useTabs: true,
	ignorePatterns: [...config.ignorePatterns, '**/*.test.js', 'test/', 'admin/', '**/adapter-config.d.ts'],
};
