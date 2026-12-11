import { useEffect, useState } from "react";

export interface MermaidThemeConfig {
  key: string;
  dark: boolean;
  background: string;
  themeVariables: Record<string, string | boolean>;
}

type PaletteKey = "bamboo" | "sea" | "rouge";

interface PaletteTokens {
  paper: string;
  paperWarm: string;
  paperDeep: string;
  cloud: string;
  ink: string;
  inkSoft: string;
  inkFaint: string;
  bamboo: string;
  bambooLight: string;
  bambooMist: string;
}

const DEFAULT_FONT_BODY = '"Noto Sans SC", "Source Han Sans SC", system-ui, sans-serif';

const FALLBACK_PALETTES: Record<"light" | "dark", Record<PaletteKey, PaletteTokens>> = {
  light: {
    bamboo: {
      paper: "#f6f3ec",
      paperWarm: "#f0ebe0",
      paperDeep: "#e8e1d3",
      cloud: "#ffffff",
      ink: "#1a1a18",
      inkSoft: "#3d3d38",
      inkFaint: "#66665f",
      bamboo: "#2d5a3d",
      bambooLight: "#3a7a52",
      bambooMist: "#e8f0eb",
    },
    sea: {
      paper: "#edf4f6",
      paperWarm: "#e0ebef",
      paperDeep: "#c7d9df",
      cloud: "#fbfdfe",
      ink: "#192e37",
      inkSoft: "#344c56",
      inkFaint: "#536973",
      bamboo: "#21657a",
      bambooLight: "#348398",
      bambooMist: "#d6ebef",
    },
    rouge: {
      paper: "#fbf0ed",
      paperWarm: "#f4e4df",
      paperDeep: "#e5cdc7",
      cloud: "#fffaf8",
      ink: "#382524",
      inkSoft: "#583c3d",
      inkFaint: "#755958",
      bamboo: "#934652",
      bambooLight: "#aa5965",
      bambooMist: "#f5dfe0",
    },
  },
  dark: {
    bamboo: {
      paper: "#222120",
      paperWarm: "#2c2a27",
      paperDeep: "#3c3935",
      cloud: "#1a1917",
      ink: "#e5e1da",
      inkSoft: "#d1cdc5",
      inkFaint: "#b8b4ac",
      bamboo: "#4faa70",
      bambooLight: "#5fc085",
      bambooMist: "#1c2e22",
    },
    sea: {
      paper: "#1b2b32",
      paperWarm: "#233840",
      paperDeep: "#344c55",
      cloud: "#152229",
      ink: "#e0edef",
      inkSoft: "#cbdde1",
      inkFaint: "#acbec4",
      bamboo: "#84ccdc",
      bambooLight: "#a5e1e7",
      bambooMist: "#28434d",
    },
    rouge: {
      paper: "#312528",
      paperWarm: "#403034",
      paperDeep: "#533d41",
      cloud: "#281f21",
      ink: "#f6e7e5",
      inkSoft: "#e4cecd",
      inkFaint: "#c7adad",
      bamboo: "#efabb4",
      bambooLight: "#f8c3c8",
      bambooMist: "#51353d",
    },
  },
};

function readCssToken(style: CSSStyleDeclaration | null, name: string, fallback: string): string {
  const value = style?.getPropertyValue(name).trim();
  return value || fallback;
}

/** Read active theme and palette tokens for Mermaid `base` theming. */
export function readMermaidTheme(): MermaidThemeConfig {
  const root = document.documentElement;
  const dark = root.getAttribute("data-theme") === "dark";
  const rawPalette = root.dataset.palette;
  const palette: PaletteKey = rawPalette === "sea" || rawPalette === "rouge" ? rawPalette : "bamboo";
  const fallback = FALLBACK_PALETTES[dark ? "dark" : "light"][palette];
  const computed = typeof window.getComputedStyle === "function" ? window.getComputedStyle(root) : null;

  const paper = readCssToken(computed, "--color-paper", fallback.paper);
  const paperWarm = readCssToken(computed, "--color-paper-warm", fallback.paperWarm);
  const paperDeep = readCssToken(computed, "--color-paper-deep", fallback.paperDeep);
  const cloud = readCssToken(computed, "--color-cloud", fallback.cloud);
  const ink = readCssToken(computed, "--color-ink", fallback.ink);
  const inkSoft = readCssToken(computed, "--color-ink-soft", fallback.inkSoft);
  const inkFaint = readCssToken(computed, "--color-ink-faint", fallback.inkFaint);
  const bamboo = readCssToken(computed, "--color-bamboo", fallback.bamboo);
  const bambooLight = readCssToken(computed, "--color-bamboo-light", fallback.bambooLight);
  const bambooMist = readCssToken(computed, "--color-bamboo-mist", fallback.bambooMist);
  const fontFamily = readCssToken(computed, "--font-body", DEFAULT_FONT_BODY);

  return {
    key: `${dark ? "dark" : "light"}:${palette}:${paper}:${bamboo}:${ink}`,
    dark,
    background: cloud,
    themeVariables: {
      darkMode: dark,
      background: "transparent",
      fontFamily,
      fontSize: "14px",
      primaryColor: bambooMist,
      primaryTextColor: ink,
      primaryBorderColor: bamboo,
      secondaryColor: paperWarm,
      secondaryTextColor: ink,
      secondaryBorderColor: paperDeep,
      tertiaryColor: cloud,
      tertiaryTextColor: inkSoft,
      tertiaryBorderColor: paperDeep,
      lineColor: inkFaint,
      textColor: ink,
      mainBkg: cloud,
      nodeBorder: bamboo,
      clusterBkg: paperWarm,
      clusterBorder: paperDeep,
      edgeLabelBackground: paper,
      titleColor: ink,
      actorBkg: bambooMist,
      actorBorder: bamboo,
      actorTextColor: ink,
      actorLineColor: paperDeep,
      signalColor: inkSoft,
      signalTextColor: ink,
      noteBkgColor: paperWarm,
      noteTextColor: ink,
      noteBorderColor: bambooLight,
    },
  };
}

/** Subscribe to theme and palette attribute changes on `<html>`. */
export function useMermaidTheme(): MermaidThemeConfig {
  const [theme, setTheme] = useState<MermaidThemeConfig>(() => readMermaidTheme());

  useEffect(() => {
    const sync = () => {
      const next = readMermaidTheme();
      setTheme((prev) => (prev.key === next.key ? prev : next));
    };
    sync();

    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-palette"],
    });
    return () => observer.disconnect();
  }, []);

  return theme;
}
