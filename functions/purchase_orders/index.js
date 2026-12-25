'use strict';
const { createHandler } = require('./lib/app');
const { readSettings, readPeople } = require('./lib/settings');
const { getStore } = require('./lib/store');

const settings = readSettings(require('./settings.json'));
// people.json comes from `npm run keys`. Without it the function does not start.
const people = readPeople(require('./people.json'), settings);

module.exports = createHandler({ getStore, settings, people });
