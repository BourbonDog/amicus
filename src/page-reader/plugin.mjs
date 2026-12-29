// The engine plugin (issue 377): everything is in hooks.js. The engine takes each export for a plugin, so there is one.
import hooks from './hooks.js';

export const AmicusPageReader = () => hooks.createHooks();
