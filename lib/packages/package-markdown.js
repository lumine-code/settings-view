const { rememberHeadings } = require("../controls/markdown-headings");

function blockExternalImages(fragment) {
  // Keep the content inert until the browser has no remote candidate to
  // fetch, including responsive alternatives supplied in raw HTML.
  for (const element of fragment.querySelectorAll("img[srcset], picture source[srcset]")) {
    element.removeAttribute("srcset");
  }
  for (const image of fragment.querySelectorAll("img[src]")) {
    const source = image.getAttribute("src").trim();
    if (!/^(?:https?:)?[/\\]{2}/i.test(source)) continue;
    image.setAttribute("data-external-src", source);
    image.removeAttribute("src");
    image.classList.add("external-image-blocked");
    image.title = "External image blocked";
  }
}

// Package details are a single long panel. Preserve the initial heading
// anchors and readable source while the visible documents acquire equations.
module.exports = class PackageMarkdown {
  render(element, source, options, remote = false) {
    const markdown = lumine.tools.markdown;
    const math = markdown.mayContainMath(source) ? markdown.createMathRenderer() : null;
    const html = markdown.render(source, {
      breaks: false,
      taskCheckboxDisabled: true,
      useGitHubHeadings: true,
      ...options,
      plugins: math ? [math.markdownIt] : [],
    });
    if (remote) {
      const fragment = markdown.convertToDOM(html);
      blockExternalImages(fragment);
      element.replaceChildren(fragment);
    } else {
      element.innerHTML = html;
    }

    if (!math?.hasMath) return;
    if (!this.observer) {
      this.waiting = new Map();
      this.controller = new AbortController();
      this.observer = new element.ownerDocument.defaultView.IntersectionObserver((entries) => {
        const { signal } = this.controller;
        if (signal.aborted) return;
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting || !target.isConnected) continue;
          const renderer = this.waiting.get(target);
          if (!renderer) continue;
          this.waiting.delete(target);
          this.observer.unobserve(target);
          rememberHeadings(target);
          renderer.apply(target, { signal }).catch((error) => {
            if (!signal.aborted) console.error("Could not typeset package documentation", error);
          });
        }
      });
    }
    this.waiting.set(element, math);
    this.observer.observe(element);
  }

  destroy() {
    this.controller?.abort();
    this.observer?.disconnect();
    this.waiting?.clear();
  }
};
