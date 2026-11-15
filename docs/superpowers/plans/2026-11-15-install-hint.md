# Install Hint (PWA) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. One task.

**Goal:** Tell phone users how to install DiscLens as an app (PWA): a real "Instalar" button where the browser allows it (Android/Chromium), step-by-step text on iPhone/iPad and on Android browsers without an install prompt; nothing once it is installed.

**Architecture:** One pure function decides the mode from the user agent and browser signals; one client-only component renders it in two variants: a section in Settings (always available) and a dismissible one-line strip at the top of the Garimpo (where it matters: in the shop). Server renders nothing for it (platform unknown on the server).

**Tech Stack:** Svelte 5, Tailwind tokens, Paraglide, lucide-svelte icons, Vitest, Playwright.

**Spec:** owner request 2026-11-15 ("vale para iPhone e Android"), AGENTS.md rules (visual tokens, ≥44 px targets, all copy in messages/*.json, base path).

## Global Constraints
- Visual: sections separated by lines, no filled cards; MonoLabel for section labels; accent `#FFC83D` only for the action (the "Instalar" button); text on accent `#1C1B19`; radius 2 px; touch targets ≥ 44 px; no horizontal scroll at 390 px.
- All UI text in `messages/pt.json` and `messages/en.json`.
- No new dependency. Icons from `lucide-svelte` (already installed).
- Storage: only `localStorage` key `dl_install_hint_dismissed` = `'1'` for the Garimpo strip; every access wrapped in try/catch (private mode).
- The offline Garimpo copy must keep working (component is client-only and has no network calls).

---

### Task 1: Install hint (Sonnet)

**Files:**
- Create: `src/lib/install.ts`, `src/lib/components/InstallHint.svelte`
- Modify: `src/routes/(app)/settings/+page.svelte` (new section after "Idioma", before "Sessão"), `src/routes/(app)/dig/+page.svelte` (strip right under the `<header>` with the h1, above the search), `messages/pt.json`, `messages/en.json`
- Test: `tests/unit/install.test.ts`, `tests/e2e/install.spec.ts`

**Interfaces:**
```ts
// src/lib/install.ts
export type InstallMode = 'installed' | 'prompt' | 'ios' | 'android-manual' | 'desktop';
export function installMode(input: {
  userAgent: string;
  standalone: boolean;      // matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
  hasPrompt: boolean;       // a beforeinstallprompt event was captured
  maxTouchPoints: number;   // navigator.maxTouchPoints (iPadOS reports "Macintosh")
}): InstallMode;
```
Order of decision: `standalone` → `'installed'`; `hasPrompt` → `'prompt'`; iOS (`/iPhone|iPad|iPod/` in UA, or `/Macintosh/` with `maxTouchPoints > 1`) → `'ios'`; `/Android/` → `'android-manual'`; else `'desktop'`.

`InstallHint.svelte` props: `{ variant: 'settings' | 'strip' }`. On mount: compute the mode, listen for `beforeinstallprompt` (call `preventDefault()`, keep the event, recompute → `'prompt'`) and `appinstalled` (→ `'installed'`); remove listeners on destroy. Renders nothing before mount.

Rendering:
- `settings` variant (a normal Settings section, `MonoLabel` "Instalar no celular" / "Install on your phone"):
  - `installed`: one line `install_done` — "O DiscLens já está instalado neste aparelho." / "DiscLens is already installed on this device."
  - `prompt`: text `install_body` — "Abra o DiscLens como um app, direto da tela inicial, e use o Garimpo mesmo com a internet fraca da loja." / "Open DiscLens like an app from your home screen and use Digging even on a shop's weak connection." + accent button `install_action` "Instalar o DiscLens" / "Install DiscLens" (min-h 44) → `event.prompt()`; on `userChoice.outcome === 'accepted'` show `install_done`.
  - `ios`: `install_body` + ordered steps: 1. `install_ios_step1` "Toque em Compartilhar" + inline `Share` icon (lucide `Share`, aria-hidden) / "Tap Share"; 2. `install_ios_step2` "Escolha “Adicionar à Tela de Início”" / "Choose “Add to Home Screen”"; 3. `install_ios_step3` "Toque em Adicionar" / "Tap Add".
  - `android-manual`: `install_body` + steps: 1. `install_android_step1` "Abra o menu do navegador" + inline `EllipsisVertical` icon / "Open the browser menu"; 2. `install_android_step2` "Escolha “Instalar app” ou “Adicionar à tela inicial”" / "Choose “Install app” or “Add to Home screen”".
  - `desktop`: one line `install_desktop` — "Abra o DiscLens no celular para instalá-lo como app." / "Open DiscLens on your phone to install it as an app."
- `strip` variant (Garimpo): only for `prompt`, `ios`, `android-manual`, and only if not dismissed. One line under the heading, `border-y border-line`, mono 12 px muted text `install_strip` "Use o Garimpo como app no celular." / "Use Digging as an app on your phone." + a text button: in `prompt` mode `install_action` (calls prompt); otherwise a link `install_how` "Como instalar" / "How to install" to the Settings page anchor `#install` (use the app's `href()` helper). Plus a close button (lucide `X`, `aria-label` `install_dismiss` "Dispensar" / "Dismiss", 44×44) that sets `dl_install_hint_dismissed` and hides it. Hidden for `installed` and `desktop`.
- Settings section gets `id="install"`.

- [ ] **Step 1: Unit tests** (`install.test.ts`): `standalone:true` → `'installed'` even with an iPhone UA and `hasPrompt:true`; Android Chrome UA + `hasPrompt:true` → `'prompt'`; iPhone Safari UA (`Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1`) → `'ios'`; iPadOS UA (`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15`) with `maxTouchPoints: 5` → `'ios'`, same UA with `0` → `'desktop'`; Android Firefox UA (`Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0`) without prompt → `'android-manual'`; Windows Chrome without prompt → `'desktop'`.
- [ ] **Step 2: e2e** (`install.spec.ts`, Chromium, logged-in dev user): (a) context with the iPhone UA above and viewport 390×844: Settings shows "Instalar no celular" and the step "Escolha “Adicionar à Tela de Início”"; Garimpo shows the strip with "Como instalar" linking to `/disclens/settings#install`; clicking "Dispensar" hides it and it stays hidden after reload. (b) `page.addInitScript` stubbing `window.matchMedia` so `(display-mode: standalone)` matches: Settings shows "O DiscLens já está instalado neste aparelho." and Garimpo shows no strip. (c) Android UA + a dispatched synthetic `beforeinstallprompt` event (an `Event('beforeinstallprompt')` with `prompt` and `userChoice` stubbed via `addInitScript`/`evaluate`): Settings shows the "Instalar o DiscLens" button; clicking it calls the stub's `prompt` (assert via a window flag) and then shows the installed line. (d) desktop 1440: Settings shows `install_desktop`, Garimpo has no strip. (e) 390 px: no horizontal scroll on Settings and Garimpo.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** `npm run test`, `npm run check`, whole `npm run e2e` (alone) → PASS. Screenshots (390 px, iPhone UA) of Settings section and Garimpo strip to `.superpowers/sdd/2026-11-15-install-hint/shots/`.
- [ ] **Step 6: Commit** `feat: show how to install DiscLens as an app on iPhone and Android`.
