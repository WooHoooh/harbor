(() => {
  "use strict";

  const root = document.documentElement;
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

  // Theme: Harbor's Midnight and Paper palettes.
  const themeToggle = $("#themeToggle");
  const themeMeta = $('meta[name="theme-color"]');

  function applyTheme(theme, persist) {
    const next = theme === "light" ? "light" : "dark";
    root.dataset.theme = next;
    if (themeToggle) {
      const label = next === "dark" ? "Switch to light theme" : "Switch to dark theme";
      themeToggle.setAttribute("aria-label", label);
      themeToggle.setAttribute("title", label);
    }
    if (themeMeta) {
      const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
      if (bg) themeMeta.setAttribute("content", bg);
    }
    if (persist) {
      try {
        localStorage.setItem("harbor-site-theme", next);
      } catch (error) {}
    }
  }

  applyTheme(root.dataset.theme === "light" ? "light" : "dark", false);
  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      applyTheme(root.dataset.theme === "light" ? "dark" : "light", true);
    });
  }

  // Header background after scroll.
  const header = $("#siteHeader");
  function syncHeader() {
    if (!header) return;
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  }
  syncHeader();
  window.addEventListener("scroll", syncHeader, { passive: true });

  // Mobile navigation.
  const navToggle = $("#navToggle");
  const mobileNav = $("#mobileNav");
  const inertTargets = [$("#main"), $(".site-footer"), $(".skip-link")].filter(Boolean);

  function setPageInert(inert) {
    inertTargets.forEach((element) => {
      element.inert = inert;
    });
  }

  function openMenu() {
    if (!navToggle || !mobileNav) return;
    mobileNav.hidden = false;
    navToggle.setAttribute("aria-expanded", "true");
    navToggle.setAttribute("aria-label", "Close menu");
    document.body.classList.add("menu-open");
    setPageInert(true);
    const firstLink = $("a", mobileNav);
    if (firstLink) firstLink.focus();
  }

  function closeMenu(returnFocus) {
    if (!navToggle || !mobileNav) return;
    const hadFocus = mobileNav.contains(document.activeElement);
    mobileNav.hidden = true;
    navToggle.setAttribute("aria-expanded", "false");
    navToggle.setAttribute("aria-label", "Open menu");
    document.body.classList.remove("menu-open");
    setPageInert(false);
    if (returnFocus || hadFocus) {
      const target = navToggle.getClientRects().length ? navToggle : $(".site-nav a");
      if (target) target.focus();
    }
  }

  if (navToggle && mobileNav) {
    navToggle.addEventListener("click", () => {
      if (mobileNav.hidden) openMenu();
      else closeMenu(true);
    });
    $$("a", mobileNav).forEach((link) => {
      link.addEventListener("click", () => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        closeMenu(false);
      });
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !mobileNav.hidden) closeMenu(true);
    });
    window.addEventListener("resize", () => {
      if (window.innerWidth > 900 && !mobileNav.hidden) closeMenu(false);
    });
  }

  // Interface preview tabs.
  const tabs = $$(".window-tab");
  const panels = tabs
    .map((tab) => document.getElementById(tab.getAttribute("aria-controls") || ""))
    .filter(Boolean);
  const mockNavItems = $$("[data-mock-nav]");
  const navByTab = {
    dashboard: "overview",
    chat: "chat",
    tree: "tree",
    usage: "usage",
  };

  function activateTab(tab, focusTab) {
    if (!tab) return;
    const targetId = tab.getAttribute("aria-controls");
    tabs.forEach((item) => {
      const selected = item === tab;
      item.setAttribute("aria-selected", selected ? "true" : "false");
      item.tabIndex = selected ? 0 : -1;
    });
    panels.forEach((panel) => {
      panel.hidden = panel.id !== targetId;
    });
    const tabKey = tab.id.replace(/^tab-/, "");
    mockNavItems.forEach((item) => {
      item.classList.toggle("is-active", item.dataset.mockNav === navByTab[tabKey]);
    });
    if (focusTab) tab.focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => activateTab(tab, false));
    tab.addEventListener("keydown", (event) => {
      let nextIndex = null;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = tabs.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      activateTab(tabs[nextIndex], true);
    });
  });

  // Copy the install commands.
  const copyButton = $("#copyCommands");
  const commandsEl = $("#commands");
  const copyLabel = copyButton ? $(".copy-label", copyButton) : null;
  const copyStatus = $("#copyStatus");
  let copyResetTimer = null;

  function commandText() {
    if (!commandsEl) return "";
    return $$("div", commandsEl)
      .map((row) => row.textContent.replace(/^\$\s*/, "").trim())
      .filter(Boolean)
      .join("\n");
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {}
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1000px";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (error) {
      return false;
    }
  }

  function resetCopyButton() {
    if (copyButton) copyButton.classList.remove("is-copied");
    if (copyLabel) copyLabel.textContent = "Copy";
    if (copyStatus) copyStatus.textContent = "";
  }

  if (copyButton && commandsEl) {
    copyButton.addEventListener("click", async () => {
      const ok = await copyText(commandText());
      window.clearTimeout(copyResetTimer);
      if (ok) {
        copyButton.classList.add("is-copied");
        if (copyLabel) copyLabel.textContent = "Copied";
        if (copyStatus) copyStatus.textContent = "Install commands copied.";
        copyResetTimer = window.setTimeout(resetCopyButton, 1800);
        return;
      }
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(commandsEl);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      if (copyLabel) copyLabel.textContent = "Selected";
      if (copyStatus) copyStatus.textContent = "Copy failed. Commands selected. Press Ctrl+C or Command+C to copy.";
      copyResetTimer = window.setTimeout(resetCopyButton, 2400);
    });
  }

  // Reveal sections as they enter the viewport.
  const reveals = $$(".reveal");
  const reducedMotion = window.matchMedia
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (!reveals.length) {
    // Nothing to reveal.
  } else if (reducedMotion || !("IntersectionObserver" in window)) {
    reveals.forEach((element) => element.classList.add("is-visible"));
  } else {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.08, rootMargin: "0px 0px -6% 0px" });
    reveals.forEach((element) => observer.observe(element));
  }

  const yearEl = $("#year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());
})();
