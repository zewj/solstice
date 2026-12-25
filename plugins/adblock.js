// Ad blocker: switches off Spotify's ad slots so audio, video and banner ads aren't fetched, and hides the boxes they leave.
//   No settings: use this plugin's own switch, then fully restart Spotify (its core keeps the slots off until then).
// Only ad delivery is touched. The account type stays what it is, so Premium features stay locked on a free account.
(async () => {
  await solstice.ready;

  // Spotify's own slot ids (1.3.x). One it doesn't know is refused and skipped.
  const SLOTS = [
    "stream", "preroll", "hpto", "leaderboard", "embedded-npv", "embedded-playlist", "embedded-playlist-leavebehind",
    "podcast-preroll", "podcast-postroll", "podcast-creator-sponsorship-1", "podcast-creator-sponsorship-2",
    ...[1, 2, 3, 4, 5].map((n) => `podcast-midroll-${n}`),
  ];
  const NOWHERE = "http://127.0.0.1:9/"; // nothing listens on the discard port
  const AVAILABLE = 0; // AdSlotEvent type: an ad was fetched and is waiting to play
  // Spotify's DOM, not a stable API: check these live after each Spotify update.
  const BOXES = [
    '[data-testid="home-ads-container"]',
    '[data-testid="embedded-ad"]',
    '[data-testid="embedded-ad-carousel"]',
    '[data-testid="ad-companion-card"]',
    'div:has(> div > [data-testid="test-ref-div"])', // the banner above the playback bar
    'section:has([data-testid="sponsored-recommendation-modal-trigger"])', // sponsored Home shelf
  ];

  const style = document.createElement("style");
  style.id = "solstice-adblock";
  style.textContent = `${BOXES.join(",\n")} { display: none !important; }`;
  document.body.appendChild(style);

  let warned = false;
  const warn = (e) => {
    if (!warned) console.warn("[adblock]", e); // once: a refused call would otherwise repeat on every track
    warned = true;
  };
  const attempt = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      warn(e);
    }
  };

  function findConnector() {
    for (const id of solstice.findSource(/adsCoreConnector:\w+/)) {
      if (!/updateAdServerEndpoint\(/.test(Function.prototype.toString.call(solstice.require.m[id]))) continue;
      const found = Object.values(solstice.require(id) ?? {}).find((v) => typeof v?.updateAdServerEndpoint === "function" && typeof v.clearSlot === "function");
      if (found) return found;
    }
    throw new Error("Spotify's ad connector wasn't found");
  }

  /** The connector can only enable slots. The settings client behind it can disable them: catch it as the connector calls it. */
  function findSettings(connector) {
    for (const id of solstice.findSource(/"spotify\.ads\.esperanto\.proto\.Settings"/)) {
      const Client = Object.values(solstice.require(id) ?? {}).find((v) => v?.SERVICE_ID === "spotify.ads.esperanto.proto.Settings");
      if (!Client) continue;
      const original = Client.prototype.getSlotSettings;
      let client;
      Client.prototype.getSlotSettings = function () {
        client = this;
        return Promise.resolve({});
      };
      try {
        connector.getSlotSettings("stream");
      } finally {
        Client.prototype.getSlotSettings = original;
      }
      if (client) return client;
    }
    throw new Error("Spotify's ad settings weren't found");
  }

  let connector, settings;
  try {
    connector = findConnector();
    settings = findSettings(connector);
  } catch (e) {
    console.error("[adblock]", e);
    solstice.ui.toast("Ad blocker: this Spotify version isn't supported, ads may play");
    if (!connector) return;
  }

  if (settings) {
    // Spotify switches slots back on by itself, e.g. when Home opens.
    const update = settings.updateSlotEnabled;
    settings.updateSlotEnabled = (message, ...rest) => update.call(settings, { ...message, enabled: false }, ...rest);
  }

  const block = (slotId) =>
    Promise.all([
      attempt(() => connector.updateAdServerEndpoint([slotId], NOWHERE)),
      attempt(() => settings?.updateSlotEnabled({ slotId, enabled: false })),
      attempt(() => connector.clearSlot(slotId)),
    ]);

  for (const slotId of SLOTS) {
    attempt(() =>
      connector.subscribeToSlot(slotId, ({ adSlotEvent } = {}) => {
        // Only AVAILABLE: clearing sends a DISCARD event, and answering that would loop.
        if (adSlotEvent?.eventType === AVAILABLE) block(slotId);
      }),
    );
  }
  // Also on every track change: Spotify creates some slots only once something plays.
  let last;
  solstice.player.onChange((s) => {
    if (s?.item?.uri === last) return;
    last = s?.item?.uri;
    SLOTS.forEach(block);
  });
  SLOTS.forEach(block);
})();
