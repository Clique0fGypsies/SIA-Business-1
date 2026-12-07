"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

type ThemeMode = "default" | "sunlight" | "oled";

const THEME_KEY = "sia_theme_v1";
const THEME_EVENT = "sia-theme-change";

function subscribeTheme(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(THEME_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(THEME_EVENT, cb);
  };
}

function getThemeSnapshot(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "sunlight" || saved === "oled" || saved === "default") return saved;
  } catch {
    // Ignore storage access errors.
  }
  return "default";
}

function getThemeServerSnapshot(): ThemeMode {
  return "default";
}

const NAV_ITEMS = [
  { href: "/", label: "Overview & Pricing", shortcut: "G H" },
  { href: "/signal", label: "SIA Signal", shortcut: "G S" },
  { href: "/screener", label: "Forensic Screener", shortcut: "G F" },
  { href: "/om-generator", label: "OM Studio", shortcut: "G O" },
  { href: "/admin", label: "Command Center", shortcut: "G A" },
];

const QUICK_COMMANDS = [
  { id: "go-home", label: "Go to Overview & Self-Serve Pricing (/)", href: "/" },
  { id: "go-signal-sales", label: "SIA Signal — 24h Daily Recorded Sales (/signal)", href: "/signal" },
  { id: "go-signal-distress", label: "SIA Signal — Stacked Distress & Debt Maturity", href: "/signal?tab=signals" },
  { id: "go-signal-tour", label: "SIA Signal — Drive-By / Tour Mode (GPS)", href: "/signal?tab=tour" },
  { id: "go-screener", label: "SIA Forensic Screener — OM & What-If Sandbox (/screener)", href: "/screener" },
  { id: "go-om-studio", label: "SIA OM Studio — Institutional Offering Memorandum (/om-generator)", href: "/om-generator" },
  { id: "go-admin", label: "SIA Command Center — Principal Ops (/admin)", href: "/admin" },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeServerSnapshot);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme === "default" ? "" : theme;
  }, [theme]);

  const applyTheme = (next: ThemeMode) => {
    document.documentElement.dataset.theme = next === "default" ? "" : next;
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore storage write errors.
    }
    window.dispatchEvent(new Event(THEME_EVENT));
    const label =
      next === "sunlight"
        ? "Outdoor Sunlight High-Contrast Mode (7:1+)"
        : next === "oled"
          ? "OLED Dark Mode"
          : "Standard Light Mode";
    setAnnouncement(`Theme switched to ${label}`);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        setQuery("");
      } else if (e.key === "Escape" && paletteOpen) {
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paletteOpen]);

  useEffect(() => {
    if (paletteOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [paletteOpen]);

  const filteredCommands = QUICK_COMMANDS.filter((cmd) =>
    cmd.label.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      <header className="site-header">
        <div className="header-inner">
          <Link href="/" className="brand-link" aria-label="Select Intelligence Analytics (SIA) Home">
            <span className="brand-title">Select Intelligence Analytics (SIA)</span>
            <span className="brand-sub">PAIO Multi-Framework Synthesis · F01–F36-B</span>
          </Link>

          <nav aria-label="Primary navigation" className="nav-row">
            {NAV_ITEMS.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="nav-link"
                  aria-current={active ? "page" : undefined}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="header-controls">
            <label htmlFor="sia-theme-select" className="sr-only">
              Display theme
            </label>
            <select
              id="sia-theme-select"
              className="input"
              style={{ width: "auto" }}
              value={theme}
              onChange={(e) => applyTheme(e.target.value as ThemeMode)}
              aria-label="Select display theme"
            >
              <option value="default">Theme: Standard</option>
              <option value="sunlight">Theme: Sunlight High-Contrast (7:1+)</option>
              <option value="oled">Theme: OLED Dark</option>
            </select>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPaletteOpen(true);
                setQuery("");
              }}
              aria-label="Open quick-jump command palette (Ctrl+K or Cmd+K)"
            >
              <span>Jump</span>
              <kbd className="mono" style={{ fontSize: "0.78rem" }}>
                Ctrl+K
              </kbd>
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="page-main">
        <div className="container">{children}</div>
      </main>

      <footer className="site-footer">
        <div className="container stack-md">
          <div className="disclaimer-box" role="note" aria-label="Mandatory legal disclaimer">
            <strong>Mandatory Non-Advisory Legal Disclaimer:</strong> Select Intelligence Analytics (SIA) — including{" "}
            <strong>SIA Signal</strong> and <strong>SIA Forensic Screener</strong> — provides automated public-record
            aggregation and informational underwriting software only. SIA is not a registered investment adviser,
            broker-dealer, licensed real estate brokerage, appraiser, lender, or law firm. Nothing on this platform
            constitutes investment, legal, tax, valuation, or brokerage advice. Users must independently verify all
            county records, offering memorandum figures, debt terms, title, environmental, and DNC/TCPA outreach
            compliance before making any acquisition or disposition decision.
          </div>
          <div className="row-between muted">
            <span>Select Intelligence Analytics (SIA) · PAIO Multi-Framework Synthesis (F01–F36-B)</span>
            <span>Phase 1 Web Application · WCAG 2.2 AA+ · Sunlight &amp; OLED Ready</span>
          </div>
        </div>
      </footer>

      {paletteOpen ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="palette-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPaletteOpen(false);
          }}
        >
          <div className="modal-panel stack-md" style={{ maxWidth: 560 }}>
            <div className="row-between">
              <h2 id="palette-title">Quick-Jump Palette</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPaletteOpen(false)}
                aria-label="Close quick-jump palette"
              >
                Close (Esc)
              </button>
            </div>
            <div>
              <label htmlFor="palette-search" className="sr-only">
                Filter destinations and actions
              </label>
              <input
                ref={searchInputRef}
                id="palette-search"
                type="search"
                className="input"
                placeholder="Type a destination (e.g., Signal, Tour, Screener, Admin)..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="stack-sm" role="list" aria-label="Quick-jump destinations">
              {filteredCommands.length === 0 ? (
                <p className="muted">No matching destinations.</p>
              ) : (
                filteredCommands.map((cmd) => (
                  <button
                    key={cmd.id}
                    type="button"
                    className="btn"
                    style={{ justifyContent: "flex-start", width: "100%" }}
                    onClick={() => {
                      setPaletteOpen(false);
                      router.push(cmd.href);
                    }}
                  >
                    {cmd.label}
                  </button>
                ))
              )}
            </div>
            <div className="row-wrap" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <span className="muted" style={{ fontSize: "0.85rem" }}>
                Quick theme:
              </span>
              <button type="button" className="btn btn-sm" onClick={() => applyTheme("default")}>
                Standard
              </button>
              <button type="button" className="btn btn-sm" onClick={() => applyTheme("sunlight")}>
                Sunlight (7:1+)
              </button>
              <button type="button" className="btn btn-sm" onClick={() => applyTheme("oled")}>
                OLED Dark
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
