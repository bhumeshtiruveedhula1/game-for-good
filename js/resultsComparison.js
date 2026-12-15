(function () {
    "use strict";

    const SCHEMA_VERSION = 1;
    const RUNS_STORAGE_KEY = "floodgame_completed_runs_v1";
    const REPLAY_STORAGE_KEY = "floodgame_pending_replay_v1";
    const MAX_STORED_RUNS = 20;

    const OBJECTIVE_INFO = {
        none: {
            label: "Free Play",
            hint: "Explore flood mitigation freely with no locked mission target."
        },
        protect_community: {
            label: "Protect the Community",
            hint: "Mission objective: reduce simulated population exposure using $50M budget and fixed threshold 55."
        },
        infrastructure_guardian: {
            label: "Infrastructure Guardian",
            hint: "Mission objective: reduce flooded critical buildings (excluding simulated-omitted Wat) under fixed threshold 55."
        },
        smart_spending: {
            label: "Smart Spending",
            hint: "Mission objective: maximize avoided modeled loss per dollar spent."
        }
    };

    const MODE_INFO = {
        standard: { label: "Standard Play", chipClass: "" },
        manual: { label: "Manual Challenge", chipClass: "is-manual" },
        assisted: { label: "Assisted Challenge", chipClass: "is-assisted" }
    };

    let runTracking = createEmptyRunTracking();
    let lastRecordedRun = null;

    function createEmptyRunTracking() {
        return {
            analysesRequested: 0,
            requestedEngines: [],
            actualEngines: [],
            fallbackCount: 0,
            lastInferenceInfo: null,
            recommendedActions: [],
            replayParityMessage: null
        };
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function formatCurrency(val) {
        if (typeof val !== "number" || !Number.isFinite(val)) return "$0";
        const sign = val < 0 ? "-" : "";
        return sign + "$" + Math.round(Math.abs(val)).toLocaleString("en-US");
    }

    function formatBcr(bcr) {
        if (typeof bcr !== "number" || !Number.isFinite(bcr)) return "0.00x";
        return bcr.toFixed(2) + "x";
    }

    function readRunsSafe() {
        try {
            const raw = window.localStorage.getItem(RUNS_STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed
                .filter(r => r && typeof r === "object" && r.schemaVersion === SCHEMA_VERSION && typeof r.cityId === "string")
                .slice(0, MAX_STORED_RUNS);
        } catch {
            return [];
        }
    }

    function writeRunsSafe(runs) {
        try {
            window.localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify(runs.slice(0, MAX_STORED_RUNS)));
            return true;
        } catch {
            return false;
        }
    }

    function computeBenefitCostRatio(avoidedLoss, expenditure) {
        if (!(expenditure > 0)) return 0;
        return Math.max(0, avoidedLoss) / expenditure;
    }

    function resolveStrategistLabel(mode, tracking) {
        if (mode === "manual") return "None (Manual Challenge)";
        if (!tracking || tracking.analysesRequested === 0) {
            return mode === "assisted" ? "Assisted (No analysis run yet)" : "Standard (Unassisted)";
        }
        const usedOv = tracking.actualEngines.includes("openvino");
        const requestedOv = tracking.requestedEngines.includes("openvino");
        if (usedOv) return "OpenVINO-Assisted";
        if (requestedOv && tracking.fallbackCount > 0) return "OpenVINO Fallback (Simulation-Assisted)";
        return "Simulation-Assisted";
    }

    function applyGameplayModeRestrictions() {
        const mode = window.floodGamePlayMode || "standard";
        const isManual = mode === "manual";

        const fiBtn = document.getElementById("fi-toggle-btn");
        const fiPanel = document.getElementById("fi-panel");
        const hudIntel = document.querySelector('.hud-circle-btn-container[data-tool="intelligence"]');
        const hudGuide = document.querySelector('.hud-circle-btn-container[data-tool="ai-guide"]');
        const tutorBubble = document.getElementById("ai-tutor-bubble");

        [fiBtn, hudIntel, hudGuide].forEach(node => {
            if (!node) return;
            node.classList.toggle("m3-mode-locked", isManual);
            if ("disabled" in node) node.disabled = isManual;
            node.setAttribute("aria-disabled", isManual ? "true" : "false");
        });

        if (isManual) {
            if (fiPanel) fiPanel.classList.add("is-hidden");
            if (tutorBubble) tutorBubble.classList.add("is-hidden");
        } else {
            const bridge = window.floodIntelligenceBridge;
            if (fiBtn && bridge && bridge.isReady() && (!fiPanel || fiPanel.classList.contains("is-hidden"))) {
                fiBtn.classList.remove("is-hidden");
            }
        }

        const modePill = document.getElementById("m3-mode-badge");
        if (modePill) {
            const info = MODE_INFO[mode] || MODE_INFO.standard;
            modePill.textContent = info.label;
            modePill.className = "m3-hud-pill " + info.chipClass;
        }

        const obj = window.floodChallengeObjective || "none";
        const objPill = document.getElementById("m3-objective-badge");
        if (objPill) {
            if (obj !== "none" && OBJECTIVE_INFO[obj]) {
                objPill.textContent = "Objective: " + OBJECTIVE_INFO[obj].label;
                objPill.classList.remove("is-hidden");
            } else {
                objPill.classList.add("is-hidden");
            }
        }
    }

    function readMenuSelections() {
        let gameplayMode = "standard";
        document.querySelectorAll('input[name="game-play-mode"]').forEach(r => {
            if (r.checked) gameplayMode = r.value;
        });
        let challengeObjective = "none";
        document.querySelectorAll('input[name="challenge-objective"]').forEach(r => {
            if (r.checked) challengeObjective = r.value;
        });
        window.floodGamePlayMode = gameplayMode;
        window.floodChallengeObjective = challengeObjective;
        return { gameplayMode, challengeObjective };
    }

    function verifyRecommendedActionsApplied(recommendedActions, changedTiles) {
        if (!Array.isArray(recommendedActions) || recommendedActions.length === 0) return null;
        const tileMap = new Map();
        (changedTiles || []).forEach(t => {
            tileMap.set(`${t.row},${t.column}`, t);
        });

        const seen = new Set();
        let totalUnique = 0;
        let activeCount = 0;

        for (const a of recommendedActions) {
            if (!a || !Number.isInteger(a.row) || !Number.isInteger(a.column)) continue;
            const key = `${a.type}:${a.row},${a.column}:${a.level}`;
            if (seen.has(key)) continue;
            seen.add(key);
            totalUnique += 1;

            const tile = tileMap.get(`${a.row},${a.column}`);
            if (!tile) continue;
            if (a.type === "floodwall" && (tile.floodWall || 0) >= (a.level || 1)) activeCount += 1;
            else if (a.type === "sandbag" && (tile.sandBag || 0) >= (a.level || 1)) activeCount += 1;
            else if (a.type === "elevate" && (tile.elevateStructure || 0) >= (a.level || 1)) activeCount += 1;
        }

        if (totalUnique === 0) return null;
        return {
            activeCount,
            totalRecommendedActions: totalUnique,
            statusText: activeCount > 0
                ? `${activeCount} of ${totalUnique} recommended action(s) active on map`
                : `0 of ${totalUnique} recommended action(s) applied`
        };
    }

    function buildCurrentRunRecord() {
        const bridge = window.floodIntelligenceBridge;
        if (!bridge || !bridge.isReady()) return null;
        const state = bridge.getCurrentState();
        const scenario = bridge.getCurrentScenario();
        const metrics = bridge.getCurrentMetrics();
        if (!state || !scenario || !metrics) return null;

        const expenditure = Number(metrics.expenses || 0);
        const startingLoss = Number(metrics.baselineUnmitigatedLoss ?? metrics.totalLoss ?? 0);
        const finalLoss = Number(metrics.totalLoss ?? 0);
        const avoidedLoss = startingLoss - finalLoss;
        const gameplayMode = window.floodGamePlayMode || scenario.gameplayMode || "standard";
        const challengeObjective = window.floodChallengeObjective || scenario.challengeObjective || "none";
        const startedAt = window.floodPlayStartedAt || window.floodCityReadyAt || Date.now();
        const verification = verifyRecommendedActionsApplied(runTracking.recommendedActions, state.changedTiles);

        return {
            schemaVersion: SCHEMA_VERSION,
            id: `${state.cityId}-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
            timestamp: new Date().toISOString(),
            cityId: state.cityId,
            scenarioMode: scenario.scenarioMode || "live",
            weatherPreset: scenario.weatherPreset || "clear",
            graphicsQuality: String(scenario.graphicsQuality || "1"),
            floodThreshold: Number(state.floodThreshold || 55),
            startingBudget: Number(state.budgetGiven || 50000000),
            gameplayMode,
            challengeObjective,
            actualEngineUsed: resolveStrategistLabel(gameplayMode, runTracking),
            startingLoss,
            finalLoss,
            expenditure,
            avoidedLoss,
            startingAffectedPeople: Number(metrics.initialEffectedPeople ?? metrics.affectedPeople ?? 0),
            affectedPeople: Number(metrics.affectedPeople ?? 0),
            totalPeople: Number(metrics.totalPeople ?? 0),
            startingAffectedBuildings: Number(metrics.initialEffectedBuilding ?? metrics.affectedBuildings ?? 0),
            affectedBuildings: Number(metrics.affectedBuildings ?? 0),
            totalBuildings: Number(metrics.totalBuildings ?? 0),
            startingFloodedCritical: Number(metrics.initialEffectedCriticalBuilding ?? metrics.floodedCritical ?? 0),
            floodedCritical: Number(metrics.floodedCritical ?? 0),
            totalCritical: Number(metrics.totalCritical ?? 0),
            benefitCostRatio: computeBenefitCostRatio(avoidedLoss, expenditure),
            analysesRequested: runTracking.analysesRequested,
            recommendedActionsVerified: verification,
            completionDurationMs: Math.max(0, Date.now() - startedAt),
            inferenceRuntime: runTracking.lastInferenceInfo ? { ...runTracking.lastInferenceInfo } : null
        };
    }

    function areRunsCompatible(a, b) {
        if (!a || !b) return false;
        return (
            a.cityId === b.cityId &&
            Math.round(a.startingBudget) === Math.round(b.startingBudget) &&
            Math.round(a.floodThreshold) === Math.round(b.floodThreshold) &&
            a.scenarioMode === b.scenarioMode &&
            a.weatherPreset === b.weatherPreset &&
            Math.round(a.startingLoss) === Math.round(b.startingLoss) &&
            Math.round(a.startingAffectedPeople) === Math.round(b.startingAffectedPeople) &&
            Math.round(a.startingAffectedBuildings) === Math.round(b.startingAffectedBuildings) &&
            Math.round(a.startingFloodedCritical) === Math.round(b.startingFloodedCritical)
        );
    }

    function createStatCard(label, value, sub, subPositive) {
        const card = el("div", "m3-stat-card");
        card.appendChild(el("div", "m3-stat-label", label));
        card.appendChild(el("div", "m3-stat-value", value));
        card.appendChild(el("div", subPositive ? "m3-stat-sub is-positive" : "m3-stat-sub", sub));
        return card;
    }

    function renderBarRow(label, fillClass, valueNum, maxNum, valueText) {
        const row = el("div", "m3-bar-row");
        row.appendChild(el("div", "", label));
        const track = el("div", "m3-bar-track");
        const fill = el("div", `m3-bar-fill ${fillClass}`);
        const pct = maxNum > 0 ? Math.min(100, Math.max(0, (valueNum / maxNum) * 100)) : 0;
        fill.style.width = `${pct.toFixed(1)}%`;
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("div", "has-text-right has-text-weight-bold", valueText));
        return row;
    }

    function renderComparisonDashboard(recordOverride) {
        const root = document.getElementById("m3-results-comparison-root");
        if (!root) return;
        root.replaceChildren();

        const record = recordOverride || lastRecordedRun || buildCurrentRunRecord();
        if (!record) return;

        const container = el("div", "m3-dashboard-section");

        // Header
        const header = el("div", "m3-dash-header");
        const isCompleted = Boolean(lastRecordedRun || recordOverride);
        header.appendChild(
            el(
                "h3",
                "m3-dash-title",
                isCompleted ? "Completed Strategy Outcome & Comparison" : "Live Strategy Status (Run In Progress)"
            )
        );
        const chipInfo = MODE_INFO[record.gameplayMode] || MODE_INFO.standard;
        const chip = el(
            "span",
            `m3-run-mode-chip ${chipInfo.chipClass}`,
            `${chipInfo.label} • ${record.actualEngineUsed}`
        );
        header.appendChild(chip);
        container.appendChild(header);

        if (runTracking.replayParityMessage) {
            const parityBanner = el("div", "m3-objective-box", runTracking.replayParityMessage);
            container.appendChild(parityBanner);
        }

        // 4 Primary Metric Cards (Section 7)
        const peopleReduced = record.startingAffectedPeople - record.affectedPeople;
        const cardsGrid = el("div", "m3-primary-cards");
        cardsGrid.appendChild(
            createStatCard(
                "Modeled Economic Loss",
                formatCurrency(record.finalLoss),
                record.avoidedLoss > 0
                    ? `-${formatCurrency(record.avoidedLoss)} vs baseline`
                    : `Baseline: ${formatCurrency(record.startingLoss)}`,
                record.avoidedLoss > 0
            )
        );
        cardsGrid.appendChild(
            createStatCard(
                "Population Exposed",
                `${record.affectedPeople.toLocaleString("en-US")}`,
                peopleReduced > 0
                    ? `${peopleReduced.toLocaleString("en-US")} fewer exposed (of ${record.totalPeople.toLocaleString("en-US")})`
                    : `Baseline: ${record.startingAffectedPeople.toLocaleString("en-US")} exposed`,
                peopleReduced > 0
            )
        );
        cardsGrid.appendChild(
            createStatCard(
                "Mitigation Expenditure",
                formatCurrency(record.expenditure),
                `Budget: ${formatCurrency(record.startingBudget)}`,
                false
            )
        );
        cardsGrid.appendChild(
            createStatCard(
                "Benefit-Cost Ratio",
                formatBcr(record.benefitCostRatio),
                record.expenditure > 0
                    ? `${formatCurrency(record.avoidedLoss)} avoided / ${formatCurrency(record.expenditure)} spent`
                    : "No mitigation expenditure recorded",
                record.benefitCostRatio >= 1
            )
        );
        container.appendChild(cardsGrid);

        // Infrastructure metrics beneath the primary cards (Section 7)
        const critReduced = record.startingFloodedCritical - record.floodedCritical;
        const bldgReduced = record.startingAffectedBuildings - record.affectedBuildings;
        const infraGrid = el("div", "m3-infra-grid");

        const critBox = el("div");
        critBox.appendChild(el("div", "m3-infra-item-label", "Flooded Critical Buildings"));
        critBox.appendChild(
            el(
                "div",
                "m3-infra-item-value",
                `${record.floodedCritical} / ${record.totalCritical}` +
                    (critReduced !== 0 ? ` (${critReduced > 0 ? "-" : "+"}${Math.abs(critReduced)} vs baseline)` : "")
            )
        );
        infraGrid.appendChild(critBox);

        const bldgBox = el("div");
        bldgBox.appendChild(el("div", "m3-infra-item-label", "Impacted Buildings"));
        bldgBox.appendChild(
            el(
                "div",
                "m3-infra-item-value",
                `${record.affectedBuildings} / ${record.totalBuildings}` +
                    (bldgReduced !== 0 ? ` (${bldgReduced > 0 ? "-" : "+"}${Math.abs(bldgReduced)} vs baseline)` : "")
            )
        );
        infraGrid.appendChild(bldgBox);

        const recActBox = el("div");
        recActBox.appendChild(el("div", "m3-infra-item-label", "Analyses & Duration"));
        const durationSec = Math.round((record.completionDurationMs || 0) / 1000);
        const recStatus = record.recommendedActionsVerified
            ? record.recommendedActionsVerified.statusText
            : record.analysesRequested + " analyses";
        recActBox.appendChild(el("div", "m3-infra-item-value", `${recStatus} • ${durationSec}s`));
        infraGrid.appendChild(recActBox);
        container.appendChild(infraGrid);

        // Optional Mission Objective outcome (Section 9 — factual outcomes, no arbitrary pass/fail)
        if (record.challengeObjective && record.challengeObjective !== "none" && OBJECTIVE_INFO[record.challengeObjective]) {
            const objInfo = OBJECTIVE_INFO[record.challengeObjective];
            let achievedText = "";
            if (record.challengeObjective === "protect_community") {
                achievedText = `Achieved outcome: ${peopleReduced.toLocaleString("en-US")} fewer people exposed (${record.startingAffectedPeople.toLocaleString("en-US")} baseline → ${record.affectedPeople.toLocaleString("en-US")} final).`;
            } else if (record.challengeObjective === "infrastructure_guardian") {
                achievedText = `Achieved outcome: ${record.floodedCritical}/${record.totalCritical} critical buildings flooded (${record.startingFloodedCritical} at baseline, delta ${critReduced >= 0 ? "-" + critReduced : "+" + Math.abs(critReduced)}).`;
            } else if (record.challengeObjective === "smart_spending") {
                achievedText = `Achieved outcome: ${formatBcr(record.benefitCostRatio)} return (${formatCurrency(record.avoidedLoss)} avoided loss on ${formatCurrency(record.expenditure)} spent).`;
            }
            container.appendChild(el("div", "m3-objective-box", `Mission Objective (${objInfo.label}): ${achievedText}`));
        }

        // OpenVINO runtime display separate from gameplay outcomes (Section 7)
        if (record.inferenceRuntime && record.inferenceRuntime.runtime === "OpenVINO") {
            const rt = record.inferenceRuntime;
            container.appendChild(
                el(
                    "div",
                    "m3-runtime-box",
                    `AI Runtime Measurement (separate from completed gameplay outcomes): ${rt.runtime} ${rt.device} • Batch inference ${Number(rt.inferenceMs || 0).toFixed(1)} ms • Analysis total ${Number(rt.elapsedMs || 0).toFixed(1)} ms.`
                )
            );
        }

        // Side-by-side Matching Runs Comparison
        const allRuns = readRunsSafe();
        const compatibleRuns = allRuns.filter(r => areRunsCompatible(r, record));
        const incompatibleCount = allRuns.length - compatibleRuns.length;

        const latestManual =
            record.gameplayMode === "manual"
                ? record
                : compatibleRuns.find(r => r.gameplayMode === "manual") || null;
        const latestAssisted =
            record.gameplayMode === "assisted"
                ? record
                : compatibleRuns.find(r => r.gameplayMode === "assisted") || null;

        const compBox = el("div", "m3-comparison-box");
        const compMeta = el("div", "m3-comparison-meta");
        compMeta.appendChild(
            el(
                "strong",
                "",
                `Scenario Comparison (${record.cityId} • ${record.scenarioMode}/${record.weatherPreset} • threshold ${record.floodThreshold})`
            )
        );
        if (incompatibleCount > 0) {
            compMeta.appendChild(
                el(
                    "span",
                    "",
                    `${incompatibleCount} incompatible stored run(s) excluded`
                )
            );
        }
        compBox.appendChild(compMeta);

        if (latestManual && latestAssisted) {
            const spendDiff = latestAssisted.expenditure - latestManual.expenditure;
            const maxSpend = Math.max(latestManual.expenditure, latestAssisted.expenditure, 1);
            const matched = Math.abs(spendDiff) <= Math.max(50000, maxSpend * 0.1);
            const spendLabel = matched
                ? `Matched Spending (Manual ${formatCurrency(latestManual.expenditure)} vs Assisted ${formatCurrency(latestAssisted.expenditure)})`
                : `Different Spending: Manual spent ${formatCurrency(latestManual.expenditure)} vs Assisted spent ${formatCurrency(latestAssisted.expenditure)} (${spendDiff >= 0 ? "+" : "-"}${formatCurrency(Math.abs(spendDiff))} difference)`;
            compBox.appendChild(el("div", matched ? "m3-spend-badge is-matched" : "m3-spend-badge", spendLabel));

            const table = document.createElement("table");
            table.className = "m3-comp-table";
            const thead = document.createElement("thead");
            const headRow = document.createElement("tr");
            ["Metric", "No-Mitigation Baseline", "Manual Challenge", "Assisted Challenge"].forEach(h => {
                headRow.appendChild(el("th", "", h));
            });
            thead.appendChild(headRow);
            table.appendChild(thead);

            const tbody = document.createElement("tbody");
            const rowsData = [
                ["Modeled Loss", formatCurrency(record.startingLoss), formatCurrency(latestManual.finalLoss), formatCurrency(latestAssisted.finalLoss)],
                ["Avoided Loss", "$0", formatCurrency(latestManual.avoidedLoss), formatCurrency(latestAssisted.avoidedLoss)],
                ["Expenditure", "$0", formatCurrency(latestManual.expenditure), formatCurrency(latestAssisted.expenditure)],
                ["People Exposed", String(record.startingAffectedPeople), String(latestManual.affectedPeople), String(latestAssisted.affectedPeople)],
                ["Flooded Critical", `${record.startingFloodedCritical}/${record.totalCritical}`, `${latestManual.floodedCritical}/${latestManual.totalCritical}`, `${latestAssisted.floodedCritical}/${latestAssisted.totalCritical}`],
                ["Benefit-Cost Ratio", "0.00x", formatBcr(latestManual.benefitCostRatio), formatBcr(latestAssisted.benefitCostRatio)],
                ["Strategist Used", "None", latestManual.actualEngineUsed, latestAssisted.actualEngineUsed]
            ];
            rowsData.forEach(cells => {
                const tr = document.createElement("tr");
                cells.forEach(cellText => tr.appendChild(el("td", "", cellText)));
                tbody.appendChild(tr);
            });
            table.appendChild(tbody);
            compBox.appendChild(table);

            const bars = el("div", "m3-bar-section");
            const maxLoss = Math.max(record.startingLoss, latestManual.finalLoss, latestAssisted.finalLoss, 1);
            bars.appendChild(el("strong", "", "Final Modeled Loss (Lower is Better)"));
            bars.appendChild(renderBarRow("Baseline", "is-baseline", record.startingLoss, maxLoss, formatCurrency(record.startingLoss)));
            bars.appendChild(renderBarRow("Manual Challenge", "is-manual", latestManual.finalLoss, maxLoss, formatCurrency(latestManual.finalLoss)));
            bars.appendChild(renderBarRow("Assisted Challenge", "is-assisted", latestAssisted.finalLoss, maxLoss, formatCurrency(latestAssisted.finalLoss)));

            const maxAvoided = Math.max(latestManual.avoidedLoss, latestAssisted.avoidedLoss, 1);
            bars.appendChild(el("strong", "", "Avoided Modeled Loss (Higher is Better)"));
            bars.appendChild(renderBarRow("Manual Challenge", "is-manual", Math.max(0, latestManual.avoidedLoss), maxAvoided, formatCurrency(latestManual.avoidedLoss)));
            bars.appendChild(renderBarRow("Assisted Challenge", "is-assisted", Math.max(0, latestAssisted.avoidedLoss), maxAvoided, formatCurrency(latestAssisted.avoidedLoss)));
            compBox.appendChild(bars);
        } else {
            const missingMsg =
                record.gameplayMode === "manual"
                    ? "Complete an Assisted Challenge run with the exact same city, scenario settings, budget, and starting baseline to unlock a side-by-side comparison."
                    : record.gameplayMode === "assisted"
                      ? "Complete a Manual Challenge run with the exact same city, scenario settings, budget, and starting baseline to unlock a side-by-side comparison."
                      : "Use Replay as Manual Challenge and Replay as Assisted Challenge below to compare unassisted vs strategy-assisted outcomes on identical starting conditions.";
            compBox.appendChild(el("p", "m3-disclaimer-note", missingMsg));
        }

        container.appendChild(compBox);
        container.appendChild(
            el(
                "p",
                "m3-disclaimer-note",
                "Educational comparison note: All figures come from FloodGame's simplified inundation and damage curves for the current city run (no strategy prediction is presented as a completed outcome). Differences reflect actual player purchases made during each completed run."
            )
        );

        root.appendChild(container);
    }

    function recordCompletedRun() {
        if (window.floodRunCompletedRecorded) {
            renderComparisonDashboard(lastRecordedRun);
            return lastRecordedRun;
        }
        const record = buildCurrentRunRecord();
        if (!record) return null;
        window.floodRunCompletedRecorded = true;
        lastRecordedRun = record;
        const runs = readRunsSafe();
        runs.unshift(record);
        writeRunsSafe(runs);
        renderComparisonDashboard(record);
        return record;
    }

    function replayAsMode(targetMode) {
        const bridge = window.floodIntelligenceBridge;
        if (!bridge || !bridge.isReady()) return;
        const scenario = bridge.getCurrentScenario();
        const metrics = bridge.getCurrentMetrics();
        if (!scenario || !metrics || scenario.isCustomMap) return;

        const payload = {
            cityId: scenario.cityId,
            scenarioMode: scenario.scenarioMode || "live",
            weatherPreset: scenario.weatherPreset || "clear",
            graphicsQuality: String(scenario.graphicsQuality || "1"),
            gameplayMode: targetMode === "manual" ? "manual" : "assisted",
            challengeObjective: window.floodChallengeObjective || scenario.challengeObjective || "none",
            expectedBaseline: {
                totalLoss: Number(metrics.baselineUnmitigatedLoss ?? metrics.totalLoss ?? 0),
                affectedPeople: Number(metrics.initialEffectedPeople ?? metrics.affectedPeople ?? 0),
                affectedBuildings: Number(metrics.initialEffectedBuilding ?? metrics.affectedBuildings ?? 0),
                floodedCritical: Number(metrics.initialEffectedCriticalBuilding ?? metrics.floodedCritical ?? 0)
            }
        };

        try {
            window.sessionStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(payload));
        } catch {}
        window.location.reload();
    }

    function applyPendingReplayIfAny() {
        let pending = null;
        try {
            const raw = window.sessionStorage.getItem(REPLAY_STORAGE_KEY);
            if (!raw) return false;
            window.sessionStorage.removeItem(REPLAY_STORAGE_KEY);
            pending = JSON.parse(raw);
        } catch {
            return false;
        }
        if (!pending || typeof pending.cityId !== "string") return false;

        let attempts = 0;
        const timer = window.setInterval(() => {
            attempts += 1;
            const cityEl = document.getElementById(pending.cityId);
            if (typeof window.startGame !== "function" || !cityEl) {
                if (attempts > 100) window.clearInterval(timer);
                return;
            }
            window.clearInterval(timer);

            const starter = document.getElementById("starterInfo");
            if (starter) starter.classList.remove("is-active");
            const modalMap = document.getElementById("modal-js-example");
            if (modalMap) modalMap.classList.remove("is-active");

            document.querySelectorAll('input[name="game-graphics"]').forEach(r => {
                r.checked = String(r.value) === String(pending.graphicsQuality || "1");
            });
            const scenarioVal = pending.scenarioMode === "historical"
                ? "historical"
                : `${pending.weatherPreset || "clear"}_live`;
            document.querySelectorAll('input[name="scenario-unified"]').forEach(r => {
                if (r.value === scenarioVal) r.checked = true;
            });
            document.querySelectorAll('input[name="game-play-mode"]').forEach(r => {
                r.checked = r.value === (pending.gameplayMode || "assisted");
            });
            document.querySelectorAll('input[name="challenge-objective"]').forEach(r => {
                r.checked = r.value === (pending.challengeObjective || "none");
            });

            window.floodGamePlayMode = pending.gameplayMode || "assisted";
            window.floodChallengeObjective = pending.challengeObjective || "none";
            window.selectedScenarioMode = pending.scenarioMode || "live";
            window.selectedWeatherPreset = pending.weatherPreset || "clear";
            window.__pendingReplayBaselineCheck = pending.expectedBaseline || null;

            window.startGame([
                0,
                pending.cityId,
                String(pending.graphicsQuality || "1"),
                pending.scenarioMode || "live",
                pending.weatherPreset || "clear"
            ]);
        }, 100);
        return true;
    }

    function verifyReplayParityOnReady() {
        const expected = window.__pendingReplayBaselineCheck;
        if (!expected) return;
        window.__pendingReplayBaselineCheck = null;
        const metrics = window.floodIntelligenceBridge?.getCurrentMetrics();
        if (!metrics) return;

        const matches =
            Math.abs(Number(metrics.totalLoss) - Number(expected.totalLoss)) <= 1 &&
            Number(metrics.affectedPeople) === Number(expected.affectedPeople) &&
            Number(metrics.affectedBuildings) === Number(expected.affectedBuildings) &&
            Number(metrics.floodedCritical) === Number(expected.floodedCritical);

        runTracking.replayParityMessage = matches
            ? `Replay parity verified: starting baseline (${formatCurrency(metrics.totalLoss)}, ${metrics.affectedPeople} exposed people) matches previous scenario.`
            : "Warning: Replay starting metrics differed from expected scenario baseline.";
    }

    function bindEvents() {
        const manualReplayBtn = document.getElementById("m3-replay-manual-btn");
        const assistedReplayBtn = document.getElementById("m3-replay-assisted-btn");
        if (manualReplayBtn) manualReplayBtn.addEventListener("click", () => replayAsMode("manual"));
        if (assistedReplayBtn) assistedReplayBtn.addEventListener("click", () => replayAsMode("assisted"));

        window.addEventListener("floodgame:statechange", evt => {
            const reason = evt?.detail?.reason;
            if (reason === "simulation_ready") {
                runTracking = createEmptyRunTracking();
                lastRecordedRun = null;
                window.floodRunCompletedRecorded = false;
                window.floodCityReadyAt = Date.now();
                applyGameplayModeRestrictions();
                verifyReplayParityOnReady();
            } else if (reason === "map_or_scenario_change") {
                runTracking = createEmptyRunTracking();
                lastRecordedRun = null;
                window.floodRunCompletedRecorded = false;
                applyGameplayModeRestrictions();
            }
        });

        window.addEventListener("floodgame:analysis_complete", evt => {
            const detail = evt?.detail || {};
            runTracking.analysesRequested += 1;
            if (detail.requestedEngine) runTracking.requestedEngines.push(detail.requestedEngine);
            if (detail.actualEngine) runTracking.actualEngines.push(detail.actualEngine);
            if (detail.fallbackReason) runTracking.fallbackCount += 1;
            if (detail.inference && detail.inference.runtime === "OpenVINO") {
                runTracking.lastInferenceInfo = {
                    runtime: detail.inference.runtime,
                    device: detail.inference.device || "CPU",
                    inferenceMs: detail.inference.ms,
                    elapsedMs: detail.elapsedMs
                };
            }
            if (Array.isArray(detail.recommendations)) {
                detail.recommendations.forEach(rec => {
                    if (Array.isArray(rec.actions)) {
                        rec.actions.forEach(a => runTracking.recommendedActions.push(a));
                    }
                });
            }
        });

        window.addEventListener("floodgame:run_completed", () => {
            recordCompletedRun();
        });

        applyPendingReplayIfAny();
    }

    window.floodResultsComparison = Object.freeze({
        readMenuSelections,
        applyGameplayModeRestrictions,
        recordCompletedRun,
        refreshDashboard: () => renderComparisonDashboard(null),
        replayAsMode,
        getStoredRuns: readRunsSafe,
        clearStoredRuns: () => {
            try { window.localStorage.removeItem(RUNS_STORAGE_KEY); } catch {}
            lastRecordedRun = null;
        },
        areRunsCompatible,
        getCurrentTracking: () => ({ ...runTracking })
    });

    document.addEventListener("DOMContentLoaded", bindEvents);
})();
