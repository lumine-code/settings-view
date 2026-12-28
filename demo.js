// Authentic package usage. Run with lumine/script/demo.js; fixtures stay in demo/.
module.exports = {
  version: 1,
  dependencies: ["language-javascript", "jupyter-repl", "jupyter-view", "jupyter-explorer"],
  viewport: { width: 1100, height: 730 },
  async before() {},
  async prepare(context) {
    const { lumine, state, fixture, open } = context;
    state.editor = await open("editing/signal.js");
    await lumine.project.setPaths([fixture("editing")]);
  },
  scenes: [
    {
      id: "scene-1",
      file: "demo.png",
      caption: "Find installed Jupyter packages in the package manager.",
      timeout: 60000,
      async run({ lumine, waitFor }) {
        await lumine.workspace.open("lumine://config/packages");
        const selector =
          ".settings-view .installed-packages-panel .inventory lumine-text-editor[mini]";
        await waitFor(() => document.querySelector(selector), "package filter");
        document.querySelector(selector).getModel().setText("jupyter");
      },
      ready() {
        const cards = document.querySelectorAll(
          ".settings-view .installed-packages-panel .package-card:not(.hidden) .package-name",
        );
        const names = Array.from(cards, (card) => card.textContent);
        return names.includes("jupyter-view") && names.every((name) => name.includes("jupyter"));
      },
    },
  ],
  async cleanup() {},
};
