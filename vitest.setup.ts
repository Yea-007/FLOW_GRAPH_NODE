if (typeof document !== "undefined" && document.compatMode !== "CSS1Compat") {
  Object.defineProperty(document, "compatMode", {
    configurable: true,
    get: () => "CSS1Compat",
  });
}
