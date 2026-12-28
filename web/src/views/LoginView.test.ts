import { describe, expect, it, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import LoginView from "./LoginView.vue";
import { useAuthStore } from "../stores/auth";

vi.mock("../stores/auth", () => ({ useAuthStore: vi.fn() }));

// Konfigurasi module di-mock agar tiap test bisa mengendalikan apakah jalur
// /sso/capture diaktifkan dan apakah user-agent = seluler.
const cfg = vi.hoisted(() => ({
  ssoCaptureEnabled: true,
  mobile: false,
}));
vi.mock("../config/extension", () => ({
  EXTENSION_ID: "mock-extension-id",
  get SSO_CAPTURE_ENABLED() {
    return cfg.ssoCaptureEnabled;
  },
  isMobileUserAgent: () => cfg.mobile,
}));

function makeStore(overrides: Record<string, any> = {}) {
  const store = {
    login: vi.fn().mockResolvedValue(undefined),
    loginViaExtension: vi.fn().mockResolvedValue("started"),
    loginWithPairCode: vi.fn().mockResolvedValue('ok'),
    isExtensionInstalled: vi.fn().mockResolvedValue(false),
    finishHandoff: vi.fn(),
    onExtensionResult: vi.fn().mockReturnValue(() => {}),
    readExtensionResult: vi.fn().mockResolvedValue({ status: "ok", active: true }),
    extensionMode: "auto",
    checking: false,
    error: null,
    isHandoffMode: false,
    ...overrides,
  };
  (useAuthStore as any).mockReturnValue(store);
  return store;
}

// Persetujuan legal wajib dicentang sebelum tombol login aktif. Hampir semua
// test di file ini menguji perilaku SETELAH persetujuan, jadi di-seed di sini;
// gate-nya sendiri diuji di describe "consent gate".
beforeEach(() => {
  localStorage.setItem("yodips_terms_accepted", "2026-09-20");
});

describe("LoginView", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    // Default utk sebagian besar test lama: jalur capture aktif, bukan HP.
    cfg.ssoCaptureEnabled = true;
    cfg.mobile = false;
  });

  it("renders login button", () => {
    makeStore();
    const w = mount(LoginView);
    expect(w.text()).toContain("Memeriksa");
    expect(w.text()).not.toContain("Login via SSO");
  });

  it("does not expose the legacy SSO capture button while extension detection is pending", async () => {
    let resolveDetection!: (value: boolean) => void;
    const detection = new Promise<boolean>((resolve) => {
      resolveDetection = resolve;
    });
    makeStore({ isExtensionInstalled: vi.fn().mockReturnValue(detection) });
    const w = mount(LoginView);
    expect(w.text()).toContain("Memeriksa");
    expect(w.find("button").attributes("disabled")).toBeDefined();
    expect(w.text()).not.toContain("Login via SSO");
    resolveDetection(false);
    await flushPromises();
    expect(w.text()).toContain("Login via SSO");
  });

  it("hides the interactive Login via SSO button when the extension is installed", async () => {
    makeStore({ isExtensionInstalled: vi.fn().mockResolvedValue(true) });
    const w = mount(LoginView);
    await flushPromises();
    expect(w.text()).not.toContain("Login via SSO");
  });

  it("keeps the interactive Login via SSO button when the extension is not installed", async () => {
    makeStore({ isExtensionInstalled: vi.fn().mockResolvedValue(false) });
    const w = mount(LoginView);
    await flushPromises();
    expect(w.text()).toContain("Login via SSO");
  });

  it("hides the interactive SSO capture button when capture is disabled (production default)", async () => {
    cfg.ssoCaptureEnabled = false;
    makeStore({ isExtensionInstalled: vi.fn().mockResolvedValue(false) });
    const w = mount(LoginView);
    await flushPromises();
    expect(w.text()).not.toContain("Login via SSO");
    expect(w.text()).toContain("Pasang di Chrome/Edge");
  });

  it("explains how to fix an undetected extension before falling back to SSO", async () => {
    makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(false),
      extensionError: "Extension tidak terdeteksi.",
    });
    const w = mount(LoginView);
    await flushPromises();
    expect(w.text()).toContain("Extension tidak terdeteksi.");
    expect(w.text()).toContain("chrome://extensions");
    // End users must never be sent to a .env file; that instruction is for
    // the developer running the web app locally, not the student logging in.
    expect(w.text()).not.toContain("VITE_EXTENSION_ID");
  });

  it("calls store.login on button click", async () => {
    const store = makeStore();
    const w = mount(LoginView);
    await flushPromises();
    await w.find('[data-test="login-primary"]').trigger("click");
    await flushPromises();
    expect(store.login).toHaveBeenCalled();
  });

  it("shows error message when login fails", () => {
    makeStore({ error: "Gagal login" });
    const w = mount(LoginView);
    expect(w.text()).toContain("Gagal login");
  });

  it("shows interactive login hint while checking", () => {
    makeStore({ checking: true });
    const w = mount(LoginView);
    expect(w.text()).toContain("selesaikan login di window browser");
  });

  it("handoff mode with #access_token= calls finishHandoff once and replaces history (never push)", async () => {
    const store = makeStore({ isHandoffMode: true });
    const router = { replace: vi.fn(), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: {
            hash: "#access_token=AAA.BBB.CCC",
            query: {},
          },
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(store.finishHandoff).toHaveBeenCalledTimes(1);
    expect(store.finishHandoff).toHaveBeenCalledWith(
      "AAA.BBB.CCC",
    );
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/");
    w.unmount();
  });

  it("returns after fragment navigation and does not start extension detection", async () => {
    const store = makeStore({
      isHandoffMode: true,
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
    });
    const router = { replace: vi.fn().mockResolvedValue(undefined), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: { hash: "#access_token=AAA.BBB.CCC", query: {} },
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(store.isExtensionInstalled).not.toHaveBeenCalled();
    expect(store.onExtensionResult).not.toHaveBeenCalled();
    w.unmount();
  });

  it("does not register listeners when extension detection resolves after unmount", async () => {
    let resolveDetection!: (value: boolean) => void;
    const detection = new Promise<boolean>((resolve) => { resolveDetection = resolve; });
    const store = makeStore({ isExtensionInstalled: vi.fn().mockReturnValue(detection) });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: { push: vi.fn() } } },
    });
    w.unmount();
    resolveDetection(true);
    await flushPromises();
    expect(store.onExtensionResult).not.toHaveBeenCalled();
  });

  it("handoff mode without token shows capture instructions", () => {
    makeStore({ isHandoffMode: true });
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: { query: {}, hash: "" },
          $router: { push: vi.fn() },
        },
      },
    });
    expect(w.text()).toContain("jalankan tool capture");
  });

  it("handoff mode instruction includes the mandatory --app-url <spaUrl> flag", () => {
    makeStore({ isHandoffMode: true });
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: { query: {}, hash: "" },
          $router: { push: vi.fn() },
        },
      },
    });
    // Rendered text() decodes HTML entities, so <spaUrl> appears literally.
    expect(w.text()).toContain("--app-url <spaUrl>");
    // The flag is mandatory: no bracketed/optional form may remain.
    expect(w.text()).not.toContain("--app-url [<spaUrl>]");
    expect(w.text()).not.toContain("--app-url &lt;spaUrl&gt;]");
  });

  it("shows an incomplete-session notice when reason=incomplete", () => {
    makeStore();
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: { query: { reason: "incomplete" } },
          $router: { push: vi.fn() },
        },
      },
    });
    expect(w.text()).toContain("belum lengkap");
  });

  it("shows Login via Extension button and registers the result listener when installed", async () => {
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
    });
    const w = mount(LoginView);
    await flushPromises();
    expect(w.text()).toContain("Login via Extension");
    expect(store.onExtensionResult).toHaveBeenCalled();
  });

  it("hides Login via Extension button when not installed", async () => {
    makeStore({ isExtensionInstalled: vi.fn().mockResolvedValue(false) });
    const w = mount(LoginView);
    await flushPromises();
    expect(w.text()).not.toContain("Login via Extension");
  });

  it("calls loginViaExtension and routes home when it returns ok", async () => {
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("ok"),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    expect(store.loginViaExtension).toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith("/");
  });

  it("releases extBusy when the owning interactive handoff rejects", async () => {
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockRejectedValue(new Error("malformed extension response")),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    const button = w.findAll("button").find((b) => b.text().includes("Login via Extension"))!;

    await button.trigger("click");
    await flushPromises();

    expect(button.attributes("disabled")).toBeUndefined();
    expect(w.text()).toContain("Login via extension gagal");
    w.unmount();
  });

  it("an older interactive catch cannot release a newer flow's extBusy", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    let resolveSecond!: (status: string) => void;
    const first = new Promise<string>((_resolve, reject) => { rejectFirst = reject; });
    const second = new Promise<string>((resolve) => { resolveSecond = resolve; });
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn()
        .mockReturnValueOnce(first)
        .mockReturnValueOnce(second),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    const button = w.findAll("button").find((b) => b.text().includes("Login via Extension"))!;

    const firstFlow = button.trigger("click");
    await flushPromises();
    const secondFlow = (w.vm as any).handleExtensionLogin();
    await flushPromises();
    rejectFirst(new Error("stale first failure"));
    await flushPromises();
    expect(button.attributes("disabled")).toBeDefined();

    resolveSecond("error");
    await Promise.all([firstFlow, secondFlow]);
    expect(button.attributes("disabled")).toBeUndefined();
    w.unmount();
  });

  it("shows waiting notice when loginViaExtension returns started", async () => {
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: { push: vi.fn() } } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    expect(w.text()).toContain("tab akan ditutup otomatis");
  });

  it("polls the extension result while waiting and finishes handoff when it returns ok", async () => {
    vi.useFakeTimers();
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      readExtensionResult: vi.fn().mockResolvedValue({ status: "ok", active: true }),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    // First poll returns active → keeps waiting, no finish yet.
    store.readExtensionResult.mockResolvedValue({
      status: "ok",
      accessToken: "jwt-poll",
    });
    await vi.advanceTimersByTimeAsync(4000);
    expect(store.readExtensionResult).toHaveBeenCalled();
    expect(store.finishHandoff).toHaveBeenCalledWith("jwt-poll", expect.any(Number));
    expect(router.push).toHaveBeenCalledWith("/");
    vi.useRealTimers();
  });

  it("stops polling and shows the error when the extension result poll returns an error", async () => {
    vi.useFakeTimers();
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      readExtensionResult: vi
        .fn()
        .mockResolvedValue({ status: "error", message: "Login belum selesai" }),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: { push: vi.fn() } } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    await vi.advanceTimersByTimeAsync(4000);
    expect(w.text()).toContain("Login belum selesai");
    const callsBefore = (store.readExtensionResult as any).mock.calls.length;
    await vi.advanceTimersByTimeAsync(4000);
    expect((store.readExtensionResult as any).mock.calls.length).toBe(
      callsBefore,
    );
    vi.useRealTimers();
  });

  it('shows the "Selesai login" confirm button when the extension runs in semi mode', async () => {
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      extensionMode: "semi",
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: { push: vi.fn() } } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    expect(w.text()).toContain("Selesai login");
  });

  it("shows the auto-mode waiting notice when the extension runs in auto mode", async () => {
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      // extensionMode defaults to 'auto' in makeStore
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: { push: vi.fn() } } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    expect(w.text()).toContain("tab akan ditutup otomatis");
  });

  it("finishes handoff when the extension posts an ok result to the window", async () => {
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    // Capture the handler registered by onExtensionResult, then invoke it.
    const handler = (store.onExtensionResult as any).mock.calls[0][0];
    handler({ status: "ok", accessToken: "jwt-win" });
    await flushPromises();
    expect(store.finishHandoff).toHaveBeenCalledWith("jwt-win", expect.any(Number));
    expect(router.push).toHaveBeenCalledWith("/");
  });

  it("shows the error message when the extension posts an error result", async () => {
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: { push: vi.fn() } } },
    });
    await flushPromises();
    const handler = (store.onExtensionResult as any).mock.calls[0][0];
    handler({ status: "error", message: "Login belum selesai" });
    await flushPromises();
    expect(w.text()).toContain("Login belum selesai");
  });

  it("maps the extension phase to the loader active step", async () => {
    vi.useFakeTimers();
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      readExtensionResult: vi
        .fn()
        .mockResolvedValue({ status: "ok", active: true, phase: "kulon" }),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: { push: vi.fn() } } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    // Let the poll run once so extPhase is set from the payload → step 1 (Kulon) active.
    await vi.advanceTimersByTimeAsync(4000);
    // step 0 (SSO) done → check icon; step 1 (Kulon) active → spinner
    const svgs = w.findAll("svg");
    expect(svgs[0].classes().join(" ")).toContain("lucide-circle-check");
    expect(svgs[1].classes().join(" ")).toContain("lucide-loader-circle");
    vi.useRealTimers();
  });

  });

describe("LoginView fragment handoff (YD-AUTH-002)", () => {
  // Valid-looking strict three-segment JWT (header.payload.signature),
  // base64url-safe. Same shape the capture tool's #access_token delivers.
  const GOOD_TOKEN = "AAA.BBB.CCC";
  const GOOD_HASH = `#access_token=${GOOD_TOKEN}`;
  const makeRoute = (hash: string, query: Record<string, unknown> = {}) => ({
    hash,
    query,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    cfg.ssoCaptureEnabled = true;
    cfg.mobile = false;
  });

  it("scrubs the URL first (history.state preserved), then finishHandoff, then router.replace (never push)", async () => {
    const store = makeStore({ isHandoffMode: true });
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    const router = { replace: vi.fn(), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: makeRoute(GOOD_HASH),
          $router: router,
        },
      },
    });
    await flushPromises();
    // Scrub happens BEFORE any store write: replaceState precedes finishHandoff.
    const rsIndex = replaceState.mock.invocationCallOrder[0];
    const fhIndex = store.finishHandoff.mock.invocationCallOrder[0];
    expect(rsIndex).toBeLessThan(fhIndex);
    // Scrub is EXACT: pathname + search only (no token, no other query/hash
    // residue), and the existing history state object is preserved (never null).
    const { pathname, search } = window.location;
    expect(replaceState).toHaveBeenCalledWith(
      window.history.state,
      "",
      `${pathname}${search}`,
    );
    expect(store.finishHandoff).toHaveBeenCalledWith(GOOD_TOKEN);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/");
    replaceState.mockRestore();
    w.unmount();
  });

  it("returns after fragment navigation without extension detection or messaging", async () => {
    const store = makeStore({
      isHandoffMode: true,
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
    });
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    const router = { replace: vi.fn(), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: makeRoute(GOOD_HASH),
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(store.isExtensionInstalled).not.toHaveBeenCalled();
    expect(store.onExtensionResult).not.toHaveBeenCalled();
    expect(store.finishHandoff).toHaveBeenCalledWith(GOOD_TOKEN);
    expect(router.replace).toHaveBeenCalledWith("/");
    replaceState.mockRestore();
    w.unmount();
  });

  it("handoff mode with a malformed or empty fragment does not scrub or consume", async () => {
    const store = makeStore({ isHandoffMode: true });
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    const router = { replace: vi.fn(), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: makeRoute("#access_token="), // empty value
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(replaceState).not.toHaveBeenCalled();
    expect(store.finishHandoff).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalledWith("/");
    replaceState.mockRestore();
    w.unmount();
  });

  it("handoff mode with a non-JWT fragment value is rejected (garbage token)", async () => {
    const store = makeStore({ isHandoffMode: true });
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    const router = { replace: vi.fn(), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: makeRoute("#access_token=not-a-jwt"), // no dots -> not JWT-shaped
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(replaceState).not.toHaveBeenCalled();
    expect(store.finishHandoff).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalledWith("/");
    replaceState.mockRestore();
    w.unmount();
  });

  it("handoff mode with a JWT-shaped but non-strict token is rejected and never persisted", async () => {
    // Three dot-separated segments but NOT strict base64url (space in a
    // segment) — must not scrub, consume, or reach any store write.
    const store = makeStore({ isHandoffMode: true, token: null });
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    const router = { replace: vi.fn(), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: makeRoute("#access_token=aaa.bbb.c cc"),
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(replaceState).not.toHaveBeenCalled();
    expect(store.finishHandoff).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalledWith("/");
    replaceState.mockRestore();
    w.unmount();
  });

  it("non-handoff mode never reads the fragment token (production behavior preserved)", async () => {
    const store = makeStore({ isHandoffMode: false });
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    const router = { replace: vi.fn(), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: makeRoute(`#access_token=${GOOD_TOKEN}`),
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(replaceState).not.toHaveBeenCalled();
    expect(store.finishHandoff).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalledWith("/");
    replaceState.mockRestore();
    w.unmount();
  });

  it("synchronous fragment path keeps explicit current-flow semantics (single-arg commit, no epoch)", async () => {
    // Justification: the fragment consume runs synchronously at mount with no
    // await before the store write, so no logout can interleave — the current
    // flow IS the owner by construction. Async paths below MUST pass an epoch;
    // this path documents the deliberate exemption (exactly one arg).
    const store = makeStore({ isHandoffMode: true });
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    const router = { replace: vi.fn(), push: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: makeRoute(GOOD_HASH),
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(store.finishHandoff).toHaveBeenCalledTimes(1);
    expect(store.finishHandoff.mock.calls[0].length).toBe(1); // no epoch arg
    expect(store.finishHandoff).toHaveBeenCalledWith(GOOD_TOKEN);
    replaceState.mockRestore();
    w.unmount();
  });
});

describe("LoginView async handoff epoch ownership (RED)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cfg.ssoCaptureEnabled = true;
    cfg.mobile = false;
  });

  async function mountAfterExtensionDetected(store: any, router: any) {
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    return w;
  }

  it("normal handoff lets the auth store own its epoch capture", async () => {
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("ok"),
    });
    const w = await mountAfterExtensionDetected(store, router);
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    // The store captures its epoch internally before its first await; the view
    // must not provide an optional bypass value.
    expect(store.loginViaExtension).toHaveBeenCalledWith();
    expect(router.push).toHaveBeenCalledWith("/");
    w.unmount();
  });

  it("late normal-handoff ok resolving AFTER logout fully never navigates", async () => {
    const logoutMod = await import("../lib/session-lifetime");
    while (logoutMod.sessionLifetime.isLogoutInProgress()) logoutMod.sessionLifetime.end();
    let resolveLogin!: (v: string) => void;
    const loginGate = new Promise<string>((resolve) => { resolveLogin = resolve; });
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockReturnValue(loginGate),
    });
    const w = await mountAfterExtensionDetected(store, router);
    const click = w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises(); // handleExtensionLogin now awaits the gated handoff
    expect(store.loginViaExtension).toHaveBeenCalled();
    logoutMod.sessionLifetime.begin();
    logoutMod.sessionLifetime.advance();
    logoutMod.sessionLifetime.end(); // fully resolves while the handoff is pending
    expect(logoutMod.sessionLifetime.isLogoutInProgress()).toBe(false);
    resolveLogin("ok"); // late pre-logout result arrives after endLogout
    await click;
    await flushPromises();
    expect(router.push).not.toHaveBeenCalled(); // must not commit navigation
    w.unmount();
  });

  it("status poll commits with the flow epoch on the fresh path", async () => {
    vi.useFakeTimers();
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      readExtensionResult: vi.fn().mockResolvedValue({ status: "ok", active: true }),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    store.readExtensionResult.mockResolvedValue({
      status: "ok",
      accessToken: "jwt-poll",
    });
    await vi.advanceTimersByTimeAsync(4000);
    // Mandatory epoch at the poll commit boundary.
    expect(store.finishHandoff).toHaveBeenCalledWith("jwt-poll", expect.any(Number));
    expect(router.push).toHaveBeenCalledWith("/");
    vi.useRealTimers();
    w.unmount();
  });

  it("late poll ok resolving AFTER logout fully never commits", async () => {
    vi.useFakeTimers();
    const logoutMod = await import("../lib/session-lifetime");
    while (logoutMod.sessionLifetime.isLogoutInProgress()) logoutMod.sessionLifetime.end();
    let resolveRead!: (v: any) => void;
    const readGate = new Promise<any>((resolve) => { resolveRead = resolve; });
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      readExtensionResult: vi.fn().mockReturnValue(readGate),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    // Recursive timeout: the first tick fires after the interval and hangs on
    // the gated read.
    await vi.advanceTimersByTimeAsync(3000);
    await flushPromises();
    expect(store.readExtensionResult).toHaveBeenCalledTimes(1);
    logoutMod.sessionLifetime.begin();
    logoutMod.sessionLifetime.advance();
    logoutMod.sessionLifetime.end(); // fully resolves while the poll read is pending
    resolveRead({ status: "ok", accessToken: "jwt-late-poll" });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(4000);
    await flushPromises();
    expect(store.finishHandoff).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    vi.useRealTimers();
    w.unmount();
  });

  it("bridge ok commits with the flow epoch on the fresh path", async () => {
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    const handler = (store.onExtensionResult as any).mock.calls[0][0];
    handler({ status: "ok", accessToken: "jwt-win" });
    await flushPromises();
    expect(store.finishHandoff).toHaveBeenCalledWith("jwt-win", expect.any(Number));
    expect(router.push).toHaveBeenCalledWith("/");
    w.unmount();
  });

  it("late bridge ok arriving AFTER logout fully never commits", async () => {
    const logoutMod = await import("../lib/session-lifetime");
    while (logoutMod.sessionLifetime.isLogoutInProgress()) logoutMod.sessionLifetime.end();
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    const handler = (store.onExtensionResult as any).mock.calls[0][0];
    logoutMod.sessionLifetime.begin();
    logoutMod.sessionLifetime.advance();
    logoutMod.sessionLifetime.end(); // fully resolves before the bridge result arrives
    handler({ status: "ok", accessToken: "jwt-late-bridge" });
    await flushPromises();
    expect(store.finishHandoff).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    w.unmount();
  });

  it("late legacy login resolving AFTER logout fully never navigates", async () => {
    const logoutMod = await import("../lib/session-lifetime");
    while (logoutMod.sessionLifetime.isLogoutInProgress()) logoutMod.sessionLifetime.end();
    let resolveLogin!: () => void;
    const loginGate = new Promise<void>((resolve) => { resolveLogin = resolve; });
    const router = { push: vi.fn(), replace: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(false),
      login: vi.fn().mockReturnValue(loginGate),
      isAuthenticated: true, // would navigate unless the view guards the epoch
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    const btn = w.findAll("button").find((b) => b.text().includes("Login via SSO"));
    expect(btn).toBeTruthy();
    const click = btn!.trigger("click");
    await flushPromises(); // handleLogin now awaits the gated login
    logoutMod.sessionLifetime.begin();
    logoutMod.sessionLifetime.advance();
    logoutMod.sessionLifetime.end(); // fully resolves while legacy capture is pending
    resolveLogin();
    await click;
    await flushPromises();
    expect(router.push).not.toHaveBeenCalled();
    w.unmount();
  });
});

describe("LoginView poll serialization (RED)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cfg.ssoCaptureEnabled = true;
    cfg.mobile = false;
  });

  it("never starts a second status read while one is still pending", async () => {
    vi.useFakeTimers();
    const router = { push: vi.fn() };
    let resolveFirst!: (v: any) => void;
    const firstGate = new Promise<any>((resolve) => { resolveFirst = resolve; });
    let reads = 0;
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      readExtensionResult: vi.fn().mockImplementation(() => {
        reads += 1;
        if (reads === 1) return firstGate; // hang the first poll read
        return Promise.resolve({ status: "ok", active: true });
      }),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    // Recursive timeout: nothing reads until the first interval elapses.
    expect(reads).toBe(0);
    await vi.advanceTimersByTimeAsync(3000); // first tick starts read #1 (pending)
    await flushPromises();
    expect(reads).toBe(1);
    await vi.advanceTimersByTimeAsync(4000); // while read #1 still pending
    await flushPromises();
    expect(reads).toBe(1); // serialized: no overlapping second read
    resolveFirst({ status: "ok", active: true });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(4000);
    await flushPromises();
    expect(reads).toBe(2); // next read only after the first settled
    vi.useRealTimers();
    w.unmount();
  });

  it("stale scheduled tick after unmount never reads (no leaked timer work)", async () => {
    // Bounded-cleanup ownership: unmount disposes the flow — a timeout that
    // was already scheduled must not perform a read after disposal.
    vi.useFakeTimers();
    const router = { push: vi.fn() };
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      readExtensionResult: vi.fn().mockResolvedValue({ status: "ok", active: true }),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    w.unmount(); // dispose while the first poll timeout is still scheduled
    await vi.advanceTimersByTimeAsync(10000);
    await flushPromises();
    expect(store.readExtensionResult).not.toHaveBeenCalled();
    expect(store.finishHandoff).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("a newer flow can poll while the older flow read is still pending", async () => {
    vi.useFakeTimers();
    const router = { push: vi.fn() };
    let resolveOldRead!: (value: any) => void;
    let reads = 0;
    const oldRead = new Promise<any>((resolve) => { resolveOldRead = resolve; });
    const store = makeStore({
      isExtensionInstalled: vi.fn().mockResolvedValue(true),
      loginViaExtension: vi.fn().mockResolvedValue("started"),
      readExtensionResult: vi.fn().mockImplementation(() => {
        reads += 1;
        return reads === 1 ? oldRead : Promise.resolve({ status: "ok", active: true });
      }),
    });
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: {} }, $router: router } },
    });
    await flushPromises();
    await w
      .findAll("button")
      .find((b) => b.text().includes("Login via Extension"))!
      .trigger("click");
    await flushPromises();
    await vi.advanceTimersByTimeAsync(3000);
    await flushPromises();
    expect(reads).toBe(1);

    const secondFlow = (w.vm as any).handleExtensionLogin();
    await secondFlow;
    await vi.advanceTimersByTimeAsync(3000);
    await flushPromises();
    expect(reads).toBe(2);

    resolveOldRead({ status: "ok", active: true });
    await flushPromises();
    w.unmount();
    vi.useRealTimers();
  });
});

describe("LoginView consent gate", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    cfg.ssoCaptureEnabled = true;
    cfg.mobile = false;
    // Override the file-level seed: this describe tests the UNCONSENTED state.
    localStorage.removeItem("yodips_terms_accepted");
  });

  it("keeps the login button disabled until the terms are accepted", async () => {
    const store = makeStore();
    const w = mount(LoginView);
    await flushPromises();

    const box = w.find('input[type="checkbox"]');
    expect(box.exists()).toBe(true);
    expect(w.html()).toContain("Syarat Layanan");
    expect((box.element as HTMLInputElement).checked).toBe(false);
    expect(w.find('[data-test="login-primary"]').attributes("disabled")).toBeDefined();

    await box.setValue(true);
    expect((w.find('[data-test="login-primary"]').element as HTMLButtonElement).disabled).toBe(false);

    // Once enabled, a click reaches the store.
    await w.find('[data-test="login-primary"]').trigger("click");
    await flushPromises();
    expect(store.login).toHaveBeenCalled();
  });

  it("does not call store.login when the button is clicked while unconsented", async () => {
    const store = makeStore();
    const w = mount(LoginView);
    await flushPromises();

    await w.find('[data-test="login-primary"]').trigger("click");
    await flushPromises();
    expect(store.login).not.toHaveBeenCalled();
  });

  it("remembers acceptance across mounts (legal version is stored)", async () => {
    const store = makeStore();
    const w = mount(LoginView);
    await flushPromises();
    await w.find('input[type="checkbox"]').setValue(true);
    expect(localStorage.getItem("yodips_terms_accepted")).toBe("2026-09-20");

    w.unmount();
    makeStore();
    const second = mount(LoginView);
    await flushPromises();
    expect((second.find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true);
    expect((second.find('[data-test="login-primary"]').element as HTMLButtonElement).disabled).toBe(false);
    expect(store.login).not.toHaveBeenCalled();
  });

  it("ignores an acceptance recorded for an older version of the terms", async () => {
    localStorage.setItem("yodips_terms_accepted", "2026-01-01");
    makeStore();
    const w = mount(LoginView);
    await flushPromises();
    expect((w.find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false);
    expect(w.find('[data-test="login-primary"]').attributes("disabled")).toBeDefined();
  });
});

describe('pair code login', () => {
  it('makes the pair form primary when no extension is installed', async () => {
    cfg.ssoCaptureEnabled = false;
    makeStore();
    const w = mount(LoginView);
    await flushPromises();
    expect(w.find('[data-test="pair-form"]').exists()).toBe(true);
    expect(w.find('[data-test="login-primary"]').exists()).toBe(false);
  });

  it('prefills a deep link but requires an explicit confirmation click', async () => {
    localStorage.removeItem('yodips_terms_accepted');
    const store = makeStore();
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: { pair: 'abcd-1234' }, hash: '' } } },
    });
    await flushPromises();
    const input = w.find('[data-test="pair-input"]').element as HTMLInputElement;
    expect(input.value).toBe('ABCD1234');
    expect(store.loginWithPairCode).not.toHaveBeenCalled();

    await w.find('input[type="checkbox"]').setValue(true);
    await flushPromises();
    expect(store.loginWithPairCode).not.toHaveBeenCalled();

    await w.find('[data-test="pair-submit"]').trigger('click');
    await flushPromises();
    expect(store.loginWithPairCode).toHaveBeenCalledWith('ABCD1234');
  });

  it('does not auto-submit a deep-link code even when consent is already stored', async () => {
    const store = makeStore();
    const w = mount(LoginView, {
      global: { mocks: { $route: { query: { pair: 'ABCD1234' }, hash: '' } } },
    });
    await flushPromises();
    expect(store.loginWithPairCode).not.toHaveBeenCalled();
    await w.find('[data-test="pair-submit"]').trigger('click');
    await flushPromises();
    expect(store.loginWithPairCode).toHaveBeenCalledTimes(1);
  });

  it('accepts a pasted claim URL', async () => {
    cfg.ssoCaptureEnabled = false;
    makeStore();
    const w = mount(LoginView);
    await flushPromises();
    await w
      .find('[data-test="pair-input"]')
      .setValue('https://sso.crunchy.my.id/login?pair=abcd-2345');
    expect((w.find('[data-test="pair-input"]').element as HTMLInputElement).value).toBe('ABCD2345');
  });

  it('does not submit a partial code', async () => {
    cfg.ssoCaptureEnabled = false;
    const store = makeStore();
    const w = mount(LoginView);
    await flushPromises();
    await w.find('[data-test="pair-input"]').setValue('ABCD');
    await flushPromises();
    expect(store.loginWithPairCode).not.toHaveBeenCalled();
    expect(w.find('[data-test="pair-submit"]').attributes('disabled')).toBeDefined();
  });

  it('does not navigate when the store reports a pair failure', async () => {
    const store = makeStore({ loginWithPairCode: vi.fn().mockResolvedValue('error') });
    const router = { push: vi.fn(), replace: vi.fn() };
    const w = mount(LoginView, {
      global: {
        mocks: {
          $route: { query: { pair: 'ABCD1234' }, hash: '' },
          $router: router,
        },
      },
    });
    await flushPromises();
    await w.find('[data-test="pair-submit"]').trigger('click');
    await flushPromises();
    expect(store.loginWithPairCode).toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('lets a handoff fragment win over a pair query', async () => {
    const store = makeStore({ isHandoffMode: true });
    const router = { replace: vi.fn(), push: vi.fn() };
    mount(LoginView, {
      global: {
        mocks: {
          $route: { hash: '#access_token=AAA.BBB.CCC', query: { pair: 'ABCD1234' } },
          $router: router,
        },
      },
    });
    await flushPromises();
    expect(store.finishHandoff).toHaveBeenCalledWith('AAA.BBB.CCC');
    expect(store.loginWithPairCode).not.toHaveBeenCalled();
  });
});
