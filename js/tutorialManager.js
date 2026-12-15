(function () {
    "use strict";

    const DISMISSED_KEY = "floodgame_tutorial_dismissed_v1";

    const ALL_STAGES = [
        {
            id: "camera",
            title: "Move the Camera",
            desc: "Drag on the 3D city to orbit, scroll to zoom, or right-drag / use arrow keys to pan.",
            selector: "#webgl-output",
            requiresIntelligence: false
        },
        {
            id: "select_building",
            title: "Select a Building",
            desc: "Click any building tile on the 3D map to inspect its structure details and exposure.",
            selector: "#webgl-output",
            requiresIntelligence: false
        },
        {
            id: "inspect_abilities",
            title: "Inspect Mitigation Abilities",
            desc: "Open the Abilities tab in the left panel or choose Prevention / Build on the bottom HUD.",
            selector: ".left-hud-panel .hud-tab-btn[data-target='mitigation-options'], .hud-circle-btn-container[data-tool='prevention']",
            requiresIntelligence: false
        },
        {
            id: "purchase_mitigation",
            title: "Purchase a Valid Mitigation",
            desc: "Check a mitigation box manually (flood wall, sandbags, elevation, or insurance) to apply it.",
            selector: ".left-hud-panel",
            requiresIntelligence: false
        },
        {
            id: "open_intelligence",
            title: "Open Flood Intelligence",
            desc: "Click the Flood Intelligence button (top-right) or INTEL in the bottom bar.",
            selector: "#fi-toggle-btn, .hud-circle-btn-container[data-tool='intelligence']",
            requiresIntelligence: true
        },
        {
            id: "analyze_city",
            title: "Analyze the Current City",
            desc: "Select an objective and click Analyze Current City to verify candidate strategies.",
            selector: "#fi-analyze-btn",
            requiresIntelligence: true
        },
        {
            id: "locate_rec",
            title: "Locate a Recommendation",
            desc: "Click Locate or Inspect on any recommendation card to focus and highlight it on the map.",
            selector: "#fi-recommendations",
            requiresIntelligence: true
        },
        {
            id: "finish_results",
            title: "Finish & Inspect Results",
            desc: "Click Start then Finish in the top HUD bar to run flooding and review your comparison report.",
            selector: "#sim-play-btn",
            requiresIntelligence: false
        }
    ];

    const PURCHASE_REASONS = new Set([
        "floodwall_purchased",
        "sandbag_purchased",
        "elevate_purchased",
        "elevate_changed",
        "insurance_purchased"
    ]);

    let activeStages = [];
    let currentIndex = 0;
    let isTutorialOpen = false;
    let ringNode = null;

    function isDismissed() {
        try {
            return window.localStorage.getItem(DISMISSED_KEY) === "true";
        } catch {
            return false;
        }
    }

    function setDismissed(val) {
        try {
            if (val) window.localStorage.setItem(DISMISSED_KEY, "true");
            else window.localStorage.removeItem(DISMISSED_KEY);
        } catch {}
    }

    function clearHighlightRing() {
        if (ringNode) {
            ringNode.classList.remove("m3-tutorial-highlight-ring");
            ringNode = null;
        }
    }

    function computeStagesForMode() {
        const mode = window.floodGamePlayMode || "standard";
        if (mode === "manual") {
            return ALL_STAGES.filter(s => !s.requiresIntelligence);
        }
        return ALL_STAGES.slice();
    }

    function renderTutorial() {
        const card = document.getElementById("m3-tutorial-card");
        if (!card) return;

        clearHighlightRing();
        if (!isTutorialOpen || !window.floodIntelligenceBridge?.isReady() || currentIndex >= activeStages.length) {
            card.classList.add("is-hidden");
            return;
        }

        const stage = activeStages[currentIndex];
        card.classList.remove("is-hidden");

        const tagEl = document.getElementById("m3-tutorial-step-tag");
        const titleEl = document.getElementById("m3-tutorial-title");
        const descEl = document.getElementById("m3-tutorial-desc");
        const fillEl = document.getElementById("m3-tutorial-progress-fill");
        const nextBtn = document.getElementById("m3-tutorial-next-btn");

        if (tagEl) tagEl.textContent = `Tutorial • Step ${currentIndex + 1} of ${activeStages.length}`;
        if (titleEl) titleEl.textContent = stage.title;
        if (descEl) descEl.textContent = stage.desc;
        if (fillEl) fillEl.style.width = `${Math.round(((currentIndex + 1) / activeStages.length) * 100)}%`;
        if (nextBtn) nextBtn.textContent = currentIndex === activeStages.length - 1 ? "Done" : "Next Step";

        if (stage.selector && stage.selector !== "#webgl-output") {
            const candidate = document.querySelector(stage.selector);
            if (candidate && !candidate.classList.contains("is-hidden")) {
                candidate.classList.add("m3-tutorial-highlight-ring");
                ringNode = candidate;
            }
        }
    }

    function advanceIfOnStage(stageId) {
        if (!isTutorialOpen || currentIndex >= activeStages.length) return;
        if (activeStages[currentIndex].id === stageId) {
            currentIndex += 1;
            if (currentIndex >= activeStages.length) {
                isTutorialOpen = false;
                setDismissed(true);
            }
            renderTutorial();
        }
    }

    function startTutorial(forceRestart) {
        if (!window.floodIntelligenceBridge?.isReady()) return false;
        activeStages = computeStagesForMode();
        if (forceRestart) {
            setDismissed(false);
            currentIndex = 0;
            isTutorialOpen = true;
        } else {
            if (isDismissed()) {
                isTutorialOpen = false;
                renderTutorial();
                return false;
            }
            currentIndex = 0;
            isTutorialOpen = true;
        }
        renderTutorial();
        return true;
    }

    function skipTutorial() {
        isTutorialOpen = false;
        setDismissed(true);
        clearHighlightRing();
        const card = document.getElementById("m3-tutorial-card");
        if (card) card.classList.add("is-hidden");
    }

    function bindTutorialListeners() {
        const skipBtn = document.getElementById("m3-tutorial-skip-btn");
        const nextBtn = document.getElementById("m3-tutorial-next-btn");
        const replayHudBtn = document.getElementById("hud-tutorial-btn");

        if (skipBtn) skipBtn.addEventListener("click", skipTutorial);
        if (nextBtn) {
            nextBtn.addEventListener("click", () => {
                if (currentIndex < activeStages.length - 1) {
                    currentIndex += 1;
                    renderTutorial();
                } else {
                    skipTutorial();
                }
            });
        }
        if (replayHudBtn) {
            replayHudBtn.addEventListener("click", () => startTutorial(true));
        }

        const webglOut = document.getElementById("webgl-output");
        if (webglOut) {
            let dragStart = null;
            webglOut.addEventListener("pointerdown", e => {
                dragStart = { x: e.clientX, y: e.clientY };
            });
            webglOut.addEventListener("pointerup", e => {
                if (!dragStart) return;
                const moved = Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y);
                dragStart = null;
                if (moved > 12) advanceIfOnStage("camera");
            });
            webglOut.addEventListener("wheel", () => advanceIfOnStage("camera"), { passive: true });
        }
        window.addEventListener("keydown", evt => {
            if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(evt.key)) {
                advanceIfOnStage("camera");
            }
        });

        window.addEventListener("floodgame:tile_selected", evt => {
            if (evt?.detail?.isBuilding) {
                advanceIfOnStage("select_building");
            }
        });

        document.addEventListener("click", evt => {
            const target = evt.target;
            if (!target || typeof target.closest !== "function") return;
            if (
                target.closest(".hud-tab-btn[data-target='mitigation-options']") ||
                target.closest(".hud-circle-btn-container[data-tool='prevention']") ||
                target.closest(".hud-circle-btn-container[data-tool='build']")
            ) {
                advanceIfOnStage("inspect_abilities");
            }
            if (
                target.closest("#fi-toggle-btn") ||
                target.closest(".hud-circle-btn-container[data-tool='intelligence']")
            ) {
                advanceIfOnStage("open_intelligence");
            }
        });

        window.addEventListener("floodgame:statechange", evt => {
            const reason = evt?.detail?.reason;
            if (reason === "simulation_ready") {
                startTutorial(false);
                return;
            }
            if (reason === "map_or_scenario_change") {
                isTutorialOpen = false;
                clearHighlightRing();
                renderTutorial();
                return;
            }
            if (PURCHASE_REASONS.has(reason)) {
                advanceIfOnStage("purchase_mitigation");
            }
        });

        window.addEventListener("floodgame:analysis_complete", evt => {
            if (evt?.detail?.ok) advanceIfOnStage("analyze_city");
        });

        window.addEventListener("floodgame:intel_located", () => {
            advanceIfOnStage("locate_rec");
        });

        window.addEventListener("floodgame:run_completed", () => {
            advanceIfOnStage("finish_results");
        });
    }

    window.floodTutorialManager = Object.freeze({
        start: () => startTutorial(true),
        skip: skipTutorial,
        isOpen: () => isTutorialOpen,
        getState: () => ({
            open: isTutorialOpen,
            currentIndex,
            totalStages: activeStages.length,
            currentStage: activeStages[currentIndex] || null,
            stages: activeStages.map(s => s.id)
        })
    });

    document.addEventListener("DOMContentLoaded", bindTutorialListeners);
})();
