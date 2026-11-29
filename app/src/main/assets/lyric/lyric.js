// StaaaaandBy lyric video page. Adapted from jizura-sync (MIT, Saqoosha) web/app.js:
// the Spotify polling and the UI are gone; the Android side pushes the song and the
// playback anchor through `window.lyric`, and this page only draws.
//
// JIZURA's renderer is a pure function of time: `frame(ctx, plan, t)` draws the instant `t`
// of a plan built once per song. Syncing is handing it the extrapolated playback position
// every animation frame. Seeks, pauses and track changes need no extra state.
(() => {
    'use strict';
    const J = window.J;
    const canvas = document.getElementById('view');
    const ctx = canvas.getContext('2d');
    const renderer = new J.Renderer();

    // Styles the random look must never pick (user's taste): paper, the horror letter, candy.
    const EXCLUDED_STYLES = new Set(['paper', 'hrCurse', 'candy']);
    // Parts (by group) that must never be used: the planner and the random look both ask
    // J.randomOk before enabling a part, so refusing here removes them everywhere.
    const EXCLUDED_PARTS = {
        // カチンコ, カセット, 駅名標, カレンダー, 路線図, ポラロイド, 障子, 掛け軸, かるた札, 目次, 値札(「お買い得」), 警告ラベル(「注意」「NOTICE」), 校正刷り(「ママ」「太字」), 名札(「○ねん○くみ」)
        layout: new Set(['clapper', 'cassette', 'stationSign', 'calendar', 'routeMap', 'polaroid', 'shoji', 'kakejiku', 'karuta', 'contents', 'priceTag', 'warningLabel', 'proofread', 'nameTag']),
        // 集中線 (the same idea exists as a decoration, a background and a screen effect)
        decor: new Set(['speedCorner']),
        bg: new Set(['speedLines']),
        fx: new Set(['focusLines']),
    };
    const baseRandomOk = J.randomOk;
    J.randomOk = (project, g, k) => {
        if (g === 'style' && EXCLUDED_STYLES.has(k)) return false;
        if (EXCLUDED_PARTS[g] && EXCLUDED_PARTS[g].has(k)) return false;
        return baseRandomOk(project, g, k);
    };
    // The moods list a few hand-picked styles that bypass randomOk; strip the excluded ones there too.
    for (const m of Object.values(J.MOODS)) if (Array.isArray(m.styles)) m.styles = m.styles.filter(k => !EXCLUDED_STYLES.has(k));

    // Fonts the user does not want, whatever the style. Every lookup goes through J.FONTS[key]
    // (styles, hard-coded picks in the packs, faceOf), so re-pointing the entry at an allowed
    // face covers all of them: the key stays, the drawn face changes.
    const FONT_SUBSTITUTES = {
        potta: 'gothic_black',     // Potta One
        reggae: 'gothic_black',    // Reggae One
        brush: 'mincho_black',     // Yuji Syuku
        pop: 'gothic_black',       // Mochiy Pop One
        round: 'gothic_black',     // M PLUS Rounded 1c
        tokumin: 'mincho_black',   // Kaisei Tokumin
    };
    for (const [key, sub] of Object.entries(FONT_SUBSTITUTES)) {
        if (J.FONTS[key] && J.FONTS[sub]) J.FONTS[key] = Object.assign({}, J.FONTS[sub], { label: J.FONTS[sub].label + ' (for ' + J.FONTS[key].label + ')' });
    }

    // Even odds for every part. JIZURA gives each part a weight `w` (basic layouts high, novelty
    // ones low) and tall-frame multipliers; flatten them so each part that fits the text is as
    // likely as any other. `portrait: 0` means "cannot be laid out on a tall frame" and stays.
    // What still shapes the pick: whether the part fits the text, not repeating the last one,
    // which entrances suit which layout, and emphasis / very short cuts.
    for (const g of J.GROUP_KEYS) {
        for (const k of J.order(g)) {
            const d = J.registry(g)[k];
            if (!d) continue;
            d.w = 1;
            if (g === 'layout' && d.portrait !== 0) d.portrait = 1;
        }
    }

    // Line breaking: word boundaries, particles, balanced width (see linebreak.js)
    const baseSplitLines = J.splitLines;
    J.splitLines = (text, maxPer) =>
        window.standbyBreakLines(text, maxPer, J.segLocale ? J.segLocale() : 'ja', baseSplitLines);

    // Characters JIZURA's HUD / title cards draw besides the lyrics (same set as its editor UI).
    const HUD_CHARS = '0123456789:./-_()【】・No.LYRICRECUNTITLEDXYlinebpminterlude—─／ ';

    // JIZURA only knows a handful of aspect keys and falls back to 16:9 for anything else.
    // Its planner and layouts work from W/H alone, so teach designSize any "w:h" key: the
    // short side stays 1080 (its design scale) and the long side follows the screen. Then the
    // plan is built for the screen's exact shape and fills it with no letterbox.
    const baseDesignSize = J.designSize;
    J.designSize = (aspect) => {
        const m = /^(\d+):(\d+)$/.exec(aspect || '');
        if (!m) return baseDesignSize(aspect);
        const w = +m[1], h = +m[2];
        if (w >= h) return [Math.round(1080 * w / h / 2) * 2, 1080];
        return [1080, Math.round(1080 * h / w / 2) * 2];
    };

    // Adaptive quality. The phone throttles its clocks hard when it gets hot on the Qi pad
    // (measured: 1.1 GHz instead of 3+, frames 8-60 ms instead of 2 ms). When frames run long,
    // draw at 1 CSS px per canvas px (a quarter of the pixels) and at 30 fps, and stay there
    // (see adapt()). Text this large still reads fine at half resolution.
    let DPR_CAP = 2;
    let MAX_FPS = 60;
    const SLOW_MS = 12;
    let slowWindows = 0;

    // Self-healing for the canvas. After a while (heavier parts make it sooner) the WebView
    // drops this canvas into a slow mode and never leaves it: the simplest cut then gets ~36
    // frames/s instead of the screen's 120, although the script's own draw time is under 1 ms.
    // Re-creating the backing store (assigning canvas.width) restores full speed at once, and
    // costs nothing visible because every frame is drawn from scratch. So: watch the rate at
    // which the browser hands out frames while drawing, and reset when it sags. If a reset did
    // not help (the content really is that heavy), wait longer before the next one.
    const HEAL_TICKS_PER_S = 45;          // below this while drawing = sagging (healthy is 60 or 120)
    let healWinStart = 0, healTicks = 0, healDraws = 0, healNextAt = 0, healBackoffMs = 3000, healCount = 0;
    function resetCanvas() {
        const w = canvas.width;
        canvas.width = w + 2; canvas.width = w;   // a real size change, then back: forces a new backing store
        lastT = -1;
    }
    function heal(now) {
        if (!healWinStart) { healWinStart = now; return; }
        const dt = now - healWinStart;
        if (dt < 1000) return;
        const ticksPerS = healTicks * 1000 / dt, drawing = healDraws >= 8;
        healWinStart = now; healTicks = 0; healDraws = 0;
        if (!drawing) return;
        if (ticksPerS >= HEAL_TICKS_PER_S) { if (now >= healNextAt) healBackoffMs = 3000; return; }
        if (now < healNextAt) return;
        resetCanvas();
        healCount++;
        console.log(`perf: ${ticksPerS.toFixed(0)} frames/s offered, canvas reset #${healCount} (next check in ${healBackoffMs / 1000}s)`);
        healNextAt = now + healBackoffMs;
        healBackoffMs = Math.min(60000, healBackoffMs * 2);
    }
    // Draw at most MAX_FPS often. The Flip's screen runs at 120 Hz, but JIZURA plans its motion at
    // 60 fps, so drawing every refresh only doubles the GPU work (and the heat on the Qi pad).
    const minFrameMs = () => 1000 / MAX_FPS - 1;

    let song = null;             // { key, title, artist, durationMs, lyrics }
    let schemes = null;          // colour schemes derived from the album art (from Android), or null
    let look = null;             // JIZURA random look (omakase) on top of the default project
    let plan = null;
    let planAspect = null;       // JIZURA aspect key the plan was built for
    let anchor = null;           // { positionMs, playing, speed, at: performance.now() }
    let lastT = -1;
    let lastDrawAt = 0;
    // frame-time stats, logged every 10 s (visible in logcat through the WebChromeClient)
    let statFrames = 0, statDraw = 0, statMax = 0, statSince = performance.now(), statTicks = 0;

    /** The window's own aspect as a reduced "w:h" key (1080x2520 → "3:7"), so the frame fills the screen. */
    function windowAspect() {
        const w = Math.max(1, Math.round(window.innerWidth)), h = Math.max(1, Math.round(window.innerHeight));
        const gcd = (a, b) => (b ? gcd(b, a % b) : a);
        const g = gcd(w, h);
        return `${w / g}:${h / g}`;
    }

    /** A fresh random look: style, mood, intensities and the plan's seed. Not tied to the track, so a song looks different every time it comes up. */
    function rollLook() {
        const rnd = Math.random;
        // wa: false = no 和風 motifs (提灯・障子・家紋…); horror stays off
        const base = Object.assign(J.defaultProject(), { extra: true, typo: true, kinetic: true, wa: false, horror: false });
        let look = J.omakase(base, rnd);
        // belt and braces: the look must not land on an excluded style
        for (let i = 0; i < 8 && EXCLUDED_STYLES.has(look.style); i++) look = J.omakase(base, rnd);
        return look;
    }

    /**
     * JIZURA resolves the style once per plan (a deep copy), and the renderer reads colours from
     * that copy. Wrap resolveStyle so the album-art schemes replace the style's own.
     */
    const baseResolveStyle = J.resolveStyle;
    J.resolveStyle = (project) => {
        const st = baseResolveStyle(project);
        if (schemes && schemes.length) st.schemes = schemes.map(sc => Object.assign({}, sc));
        // No film grain and no scanlines. Each is a full-frame 'overlay' / 'multiply' fill, and
        // blends that read the destination are very slow in the phone's WebView. Measured on a
        // Galaxy Z Flip7 at full resolution with the mono style (grain 0.9, scan 0.3):
        // 6 draws/s with both, 28 without. Paper and vignette stay.
        if (st.texture) { st.texture.grain = 0; st.texture.scan = 0; }
        // No per-style favourites among the parts: every part gets its own (flattened) weight.
        st.bias = { layout: {}, enter: {}, exit: {}, treat: {}, bg: {}, cam: {}, trans: {}, fx: {} };
        st.decor = {};
        return st;
    };

    function buildPlan() {
        if (!song) { plan = null; return; }
        const project = Object.assign(J.defaultProject(), {
            extra: true, typo: true, kinetic: true, horror: false, wa: false,
            title: song.title, artist: song.artist, lyrics: song.lyrics,
            aspect: (planAspect = windowAspect()), fps: 60,
        }, look);
        // per-part palettes of layouts / motions; without it every cut is an independent draw
        project.unify = true;
        // JIZURA's HUD (title bar, REC, timecode, LYRIC n/m) is off: the standby screen has its own clock and track info.
        // koma 0 = draw every frame: the random look may pick a 12 / 8 fps hand-drawn stepping, which reads as stutter here.
        project.fx = Object.assign({}, project.fx, { hud: 'off', koma: 0, onTwos: false });
        // LRC times are the whole timing: no BPM grid to snap to.
        project.timing = Object.assign({}, project.timing, { bpm: 0, snap: false });
        // The random look only switches on the parts tagged for its mood (plus a sprinkle), which
        // leaves most parts all but unseen. Enable everything instead: the exclusions above
        // (J.randomOk) still apply, and the mood keeps deciding the intensities in project.fx.
        project.enabled = J.defaultProject().enabled;
        plan = J.plan(project, song.durationMs ? { duration: song.durationMs / 1000 } : null);
        console.log(`look: style=${project.style} (${(J.STYLES[project.style] || {}).name || '?'}) mood=${project.mood} ` +
            `colours=${schemes ? 'album art' : 'style'} cuts=${plan.cuts.length}`);
        lastT = -1;
        sizeCanvas();
        J.ensureFonts(song.lyrics + song.title + song.artist + HUD_CHARS, J.fontsOfPlan(plan))
            .then(() => { lastT = -1; })      // redraw once the real fonts are in
            .catch(() => {});
    }

    function sizeCanvas() {
        if (!plan) return;
        const ar = plan.W / plan.H;
        let cssW = window.innerWidth, cssH = cssW / ar;
        if (cssH > window.innerHeight) { cssH = window.innerHeight; cssW = cssH * ar; }
        const dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
        const pw = Math.round(Math.min(plan.W, cssW * dpr)), ph = Math.round(pw / ar);
        if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; lastT = -1; }
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
    }

    function positionMs() {
        if (!anchor) return 0;
        const run = anchor.playing ? (performance.now() - anchor.at) * anchor.speed : 0;
        return anchor.positionMs + run;
    }

    function tick() {
        requestAnimationFrame(tick);
        statTicks++;
        const now = performance.now();
        healTicks++; heal(now);
        if (now - statSince >= 10000) {
            if (statFrames) {
                const avg = statDraw / statFrames;
                console.log(`perf: ${(statTicks * 1000 / (now - statSince)).toFixed(1)} ticks/s, drew ${statFrames}, ` +
                    `draw avg ${avg.toFixed(1)} ms, max ${statMax.toFixed(1)} ms, canvas ${canvas.width}x${canvas.height}, fps cap ${MAX_FPS}`);
                adapt(avg, statFrames, statTicks * 1000 / (now - statSince));
            }
            statFrames = 0; statDraw = 0; statMax = 0; statTicks = 0; statSince = now;
        }
        if (!plan || !song) return;
        if (now - lastDrawAt < minFrameMs()) return;
        const t = Math.min(Math.max(0, positionMs() / 1000), plan.duration - 1e-3);
        // Paused: the picture does not change, so do not burn the GPU redrawing it.
        if (t === lastT) return;
        lastT = t;
        lastDrawAt = now;
        const t0 = performance.now();
        // fast: skip JIZURA's blur filters and glow. Measured on a Galaxy Z Flip7: with them the
        // page managed 4-6 fps (60-140 ms per frame); without them 110+ fps at full resolution.
        renderer.frame(ctx, plan, t, { scale: canvas.width / plan.W, fast: true, noHud: true });
        const dt = performance.now() - t0;
        healDraws++; statFrames++; statDraw += dt; if (dt > statMax) statMax = dt;
    }

    /**
     * Step quality down after 2 slow 10 s windows, and stay there until the page goes away.
     * A window is slow when frames took long to draw OR few of them made it to the screen
     * (the compositor, not this script, is the bottleneck on a throttled phone); windows with
     * hardly any draws (paused, track change) are ignored.
     * There is no step back up: being quick at half resolution says nothing about full
     * resolution, and stepping up made the picture alternate between smooth and choppy
     * every minute.
     */
    function adapt(avgMs, drawn, ticksPerS) {
        if (drawn < 20 || (DPR_CAP <= 1 && MAX_FPS <= 30)) return;
        if (avgMs > SLOW_MS || ticksPerS < 20) slowWindows++; else slowWindows = 0;
        if (slowWindows >= 2) {
            DPR_CAP = 1; MAX_FPS = 30; slowWindows = 0;
            console.log('perf: frames are slow, dropping to half resolution / 30 fps for good');
            sizeCanvas();
        }
    }

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
        sizeCanvas();
        // A different window shape may want a different JIZURA aspect, which is a new plan.
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { if (song && windowAspect() !== planAspect) buildPlan(); }, 300);
    });

    window.lyric = {
        /** @param {{key: string, title: string, artist: string, durationMs: number, lrc: string, schemes?: object[]}} s */
        setSong(s) {
            if (song && song.key === s.key) return;
            const { lyrics } = window.lrcToJizura(s.lrc);
            song = { key: s.key, title: s.title, artist: s.artist, durationMs: s.durationMs, lyrics };
            schemes = Array.isArray(s.schemes) && s.schemes.length ? s.schemes : null;
            look = rollLook();
            buildPlan();
        },
        /**
         * Colour schemes from the album art, which may arrive after the song (the art loads
         * asynchronously). The plan holds its own resolved style, so swap its schemes in place:
         * the renderer picks them up on the next frame, no rebuild.
         * @param {{key: string, schemes: object[]|null}} c
         */
        setColors(c) {
            if (!song || song.key !== c.key) return;
            schemes = Array.isArray(c.schemes) && c.schemes.length ? c.schemes : null;
            if (plan && plan.style) {
                if (schemes) plan.style.schemes = schemes.map(sc => Object.assign({}, sc));
                else plan.style.schemes = baseResolveStyle({ style: look.style }).schemes;
                lastT = -1;
            }
        },
        clear() {
            song = null; plan = null; lastT = -1;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        },
        /** @param {{positionMs: number, playing: boolean, speed: number}} a */
        setAnchor(a) {
            anchor = { positionMs: a.positionMs, playing: !!a.playing, speed: a.speed || 1, at: performance.now() };
        },
        /** A fresh random look for the current song. */
        reroll() { if (!song) return; look = rollLook(); buildPlan(); },
    };

    requestAnimationFrame(tick);
})();
