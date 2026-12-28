// ioBroker oxlint configuration, see https://github.com/ioBroker/ox-config
import config from '@iobroker/ox-config';

export default {
	...config,
	// files to exclude from linting
	ignorePatterns: [
		...(config.ignorePatterns ?? []),
		'.dev-server/',
		'.vscode/',
		'**/*.test.js',
		'test/',
		'*.config.mts',
		'admin/',
		'**/adapter-config.d.ts',
	],
	overrides: [
		...(config.overrides ?? []),
		{
			// web components run in the browser
			files: ['src-webcomponents/**/*.js'],
			env: { browser: true },
		},
	],
};
