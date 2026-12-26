const { beforeEach, afterEach } = require("node:test");

module.exports = function useTestTimers() {
  let timers;
  beforeEach((t) => {
    timers = t.mock.timers;
    timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  });
  // The next workspace must be built with real timers during editor teardown.
  afterEach(() => timers.reset());
  return (ms) => timers.tick(ms);
};
