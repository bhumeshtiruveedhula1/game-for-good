(function () {
    "use strict";

    const OBJECTIVE_LABELS = {
        protect_people: "Protect People",
        economic_efficiency: "Economic Efficiency",
        protect_infrastructure: "Protect Infrastructure",
    };

    const SOURCE_LABELS = {
        exact_individual: { text: "Exact Simulation", cls: "fi-source-exact" },
        additive_verified: { text: "Additive Shortlist • Verified", cls: "fi-source-additive" },
        neural_verified: { text: "OpenVINO Shortlist • Verified", cls: "fi-source-neural" },
    };

    let currentResult = null;
    let isAnalyzing = false;
    let userEditedSpendingCap = false;
    let pendingPairTracker = null;

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function formatCurrency(value) {
        if (typeof value !== "number" || !Number.isFinite(value)) return "N/A";
        const sign = value < 0 ? "-" : "";
        return sign + "$" + Math.round(Math.abs(value)).toLocaleString("en-US");
    }

    function formatSignedCurrency(value) {
        if (typeof value !== "number" || !Number.isFinite(value)) return "N/A";
        const prefix = value > 0 ? "+" : value < 0 ? "-" : "";
        return prefix + "$" + Math.round(Math.abs(value)).toLocaleString("en-US");
    }

    function formatBcr(bcr) {
        if (typeof bcr !== "number" || !Number.isFinite(bcr)) return "Undefined";
        return bcr.toFixed(2) + "x";
    }

    function formatMs(ms) {
        if (typeof ms !== "number" || !Number.isFinite(ms)) return "N/A";
        return ms.toFixed(1) + " ms";
    }

    function getBridge() {
        return window.floodIntelligenceBridge || null;
    }

    function setBanner(id, message, visible) {
        const node = document.getElementById(id);
        if (!node) return;
        if (visible && message) {
            node.textContent = message;
            node.classList.remove("is-hidden");
        } else {
            node.textContent = "";
            node.classList.add("is-hidden");
        }
    }

    function syncSpendingCapInput(forceReset) {
        const input = document.getElementById("fi-spending-cap");
        const formatted = document.getElementById("fi-spending-cap-formatted");
        const bridge = getBridge();
        if (!input || !bridge || !bridge.isReady()) return;

        const state = bridge.getCurrentState();
        if (!state) return;
        const remaining = Math.max(0, Math.floor(state.remainingBudget));
        input.max = String(remaining);

        if (forceReset || !userEditedSpendingCap) {
            input.value = String(remaining);
            if (forceReset) userEditedSpendingCap = false;
        } else {
            const parsed = Number(input.value);
            if (!Number.isFinite(parsed) || parsed < 0) {
                input.value = "0";
            } else if (parsed > remaining) {
                input.value = String(remaining);
            }
        }

        if (formatted) {
            const val = Number(input.value);
            formatted.textContent = Number.isFinite(val)
                ? `Cap: ${formatCurrency(val)} / ${formatCurrency(remaining)} available`
                : `Available: ${formatCurrency(remaining)}`;
        }
    }

    function updatePanelVisibility(open) {
        const panel = document.getElementById("fi-panel");
        const toggleBtn = document.getElementById("fi-toggle-btn");
        const minimap = document.getElementById("minimap-hud");
        const hudIntelBtn = document.querySelector('.hud-circle-btn-container[data-tool="intelligence"]');
        if (!panel) return;

        if (open) {
            if (typeof window.toggleAITutorBubble === "function") {
                window.toggleAITutorBubble(false);
            }
            panel.classList.remove("is-hidden");
            if (toggleBtn) toggleBtn.classList.add("is-hidden");
            if (minimap) minimap.classList.add("fi-slid-out");
            if (hudIntelBtn) hudIntelBtn.classList.add("active-tool");
            syncSpendingCapInput(false);
        } else {
            panel.classList.add("is-hidden");
            const bridge = getBridge();
            if (toggleBtn && bridge && bridge.isReady()) {
                toggleBtn.classList.remove("is-hidden");
            }
            if (minimap) minimap.classList.remove("fi-slid-out");
            if (hudIntelBtn) hudIntelBtn.classList.remove("active-tool");
        }
    }

    window.toggleFloodIntelligence = function (forceState) {
        const panel = document.getElementById("fi-panel");
        if (!panel) return;
        const isHidden = panel.classList.contains("is-hidden");
        const shouldOpen = typeof forceState === "boolean" ? forceState : isHidden;
        if (shouldOpen && window.floodGamePlayMode === "manual") {
            updatePanelVisibility(false);
            return false;
        }
        updatePanelVisibility(shouldOpen);
    };

    function clearRenderedResults() {
        const cards = document.getElementById("fi-recommendations");
        const bestPair = document.getElementById("fi-best-learned-pair");
        const empty = document.getElementById("fi-empty-state");
        const diag = document.getElementById("fi-diagnostics");
        if (cards) cards.replaceChildren();
        if (bestPair) {
            bestPair.replaceChildren();
            bestPair.classList.add("is-hidden");
        }
        if (empty) empty.classList.add("is-hidden");
        if (diag) diag.classList.add("is-hidden");
        setBanner("fi-attribution-banner", "", false);
    }

    function renderPairChecklistBanner() {
        const box = document.getElementById("fi-pair-progress-banner");
        if (!box) return;
        box.replaceChildren();
        if (!pendingPairTracker || !pendingPairTracker.otherAction) {
            box.classList.add("is-hidden");
            return;
        }
        const { inspectedAction, otherAction } = pendingPairTracker;
        const text = el(
            "div",
            "",
            `Action 1 (${inspectedAction.title} at (${inspectedAction.row}, ${inspectedAction.column})) was applied. Combined pair benefit is not yet established until (${otherAction.row}, ${otherAction.column}) is also purchased or you re-analyze.`
        );
        const btnRow = el("div", "fi-card-actions");
        btnRow.style.marginTop = "6px";

        const locateBtn = el("button", "fi-btn-locate", `Locate (${otherAction.row}, ${otherAction.column})`);
        locateBtn.type = "button";
        locateBtn.addEventListener("click", () => {
            const bridge = getBridge();
            if (!bridge) return;
            bridge.highlightTile(otherAction.row, otherAction.column);
            bridge.focusTile(otherAction.row, otherAction.column);
            if (typeof window.selectTile === "function") {
                window.selectTile(otherAction.row, otherAction.column);
            }
        });

        const inspectBtn = el("button", "fi-btn-inspect", `Inspect Step 2 (${otherAction.row}, ${otherAction.column})`);
        inspectBtn.type = "button";
        inspectBtn.addEventListener("click", () => {
            const bridge = getBridge();
            if (!bridge) return;
            bridge.highlightTile(otherAction.row, otherAction.column);
            bridge.focusTile(otherAction.row, otherAction.column);
            bridge.openMitigationControls(otherAction);
        });

        btnRow.appendChild(locateBtn);
        btnRow.appendChild(inspectBtn);
        box.appendChild(text);
        box.appendChild(btnRow);
        box.classList.remove("is-hidden");
    }

    function verifyCurrentMatchOrInvalidate() {
        const bridge = getBridge();
        if (!currentResult || !bridge || !bridge.isReady()) return false;
        const liveRev = bridge.getStateRevision();
        const liveFp = bridge.getStateFingerprint();
        if (liveRev !== currentResult.stateRevision || liveFp !== currentResult.stateFingerprint) {
            invalidateRecommendations(liveRev, "Live city state changed before inspecting recommendation.");
            return false;
        }
        return true;
    }

    function invalidateRecommendations(newRevision, customMessage) {
        const oldRev = currentResult?.stateRevision;
        currentResult = null;
        clearRenderedResults();
        const bridge = getBridge();
        if (bridge) bridge.clearHighlights();
        const msg =
            customMessage ||
            `City state changed (rev ${oldRev ?? "?"} → rev ${newRevision}). Previous recommendations were invalidated so stale costs and benefits are never shown. Click Analyze Current City to update.`;
        setBanner("fi-stale-banner", msg, true);
        setBanner("fi-action-status", "", false);
    }

    function handleLocate(rec, targetAction) {
        if (!verifyCurrentMatchOrInvalidate()) return;
        const bridge = getBridge();
        if (!bridge) return;

        if (rec.actions.length > 1) {
            bridge.highlightTiles(rec.actions.map(a => ({ row: a.row, column: a.column })));
        } else {
            bridge.highlightTile(targetAction.row, targetAction.column);
        }
        bridge.focusTile(targetAction.row, targetAction.column);
        if (typeof window.selectTile === "function") {
            window.selectTile(targetAction.row, targetAction.column);
        }
        const clearBtn = document.getElementById("fi-clear-highlights-btn");
        if (clearBtn) clearBtn.disabled = false;

        setBanner(
            "fi-action-status",
            `Located ${targetAction.title} at (${targetAction.row}, ${targetAction.column}) — ${targetAction.targetLabel}.`,
            true
        );
        window.dispatchEvent(new CustomEvent("floodgame:intel_located", { detail: { row: targetAction.row, column: targetAction.column, action: targetAction } }));
    }

    function handleInspect(rec, targetAction) {
        if (!verifyCurrentMatchOrInvalidate()) return;
        const bridge = getBridge();
        if (!bridge) return;

        if (rec.actions.length > 1) {
            const other = rec.actions.find(
                a => a.row !== targetAction.row || a.column !== targetAction.column || a.type !== targetAction.type
            );
            pendingPairTracker = {
                pairId: rec.id,
                inspectedAction: targetAction,
                otherAction: other || null,
                sourceRevision: currentResult.stateRevision,
            };
            bridge.highlightTiles(rec.actions.map(a => ({ row: a.row, column: a.column })));
        } else {
            pendingPairTracker = null;
            bridge.highlightTile(targetAction.row, targetAction.column);
        }

        bridge.focusTile(targetAction.row, targetAction.column);
        bridge.openMitigationControls(targetAction);
        const clearBtn = document.getElementById("fi-clear-highlights-btn");
        if (clearBtn) clearBtn.disabled = false;

        setBanner(
            "fi-action-status",
            `Opened ${targetAction.title} at (${targetAction.row}, ${targetAction.column}) in Abilities. Confirm the purchase using the existing mitigation checkbox.`,
            true
        );
        window.dispatchEvent(new CustomEvent("floodgame:intel_located", { detail: { row: targetAction.row, column: targetAction.column, action: targetAction } }));
    }

    function buildMetric(label, value, good) {
        const box = el("div", "fi-metric");
        box.appendChild(el("div", "fi-metric-label", label));
        box.appendChild(el("div", good ? "fi-metric-value is-good" : "fi-metric-value", value));
        return box;
    }

    function buildRecommendationCard(rec, rankLabel, inferenceInfo) {
        const card = el("div", "fi-card");
        card.dataset.recId = rec.id;

        const header = el("div", "fi-card-header");
        const titleText =
            (rankLabel ? rankLabel + " • " : "") +
            rec.actions.map(a => a.title).join(" + ");
        header.appendChild(el("div", "fi-card-title", titleText));

        const badgeMeta = SOURCE_LABELS[rec.source] || { text: rec.source, cls: "fi-source-exact" };
        header.appendChild(el("span", `fi-source-badge ${badgeMeta.cls}`, badgeMeta.text));
        card.appendChild(header);

        const targets = el("div", "fi-targets");
        rec.actions.forEach((a, idx) => {
            const prefix = rec.actions.length > 1 ? `Action ${idx + 1}: ` : "Target: ";
            targets.appendChild(
                el(
                    "div",
                    "",
                    `${prefix}(${a.row}, ${a.column}) • ${a.targetLabel} • Required level: ${a.level} ft`
                )
            );
        });
        card.appendChild(targets);

        if (rec.actions.length > 1) {
            card.appendChild(
                el(
                    "div",
                    "fi-pair-note",
                    "Combined intervention: reported cost and simulator benefits apply to both actions together."
                )
            );
        }

        if (rec.secondaryBenefitOnly && rec.secondaryBenefitNote) {
            card.appendChild(el("div", "fi-secondary-note", rec.secondaryBenefitNote));
        }

        const grid = el("div", "fi-metrics-grid");
        grid.appendChild(buildMetric("Incremental Cost", formatCurrency(rec.incrementalCost), false));
        grid.appendChild(
            buildMetric(
                "Avoided Modeled Loss",
                formatCurrency(rec.exact.avoidedDamage),
                rec.exact.avoidedDamage > 0
            )
        );
        grid.appendChild(
            buildMetric(
                "Population Protected",
                `${rec.exact.reducedPopulationExposure} people`,
                rec.exact.reducedPopulationExposure > 0
            )
        );
        grid.appendChild(
            buildMetric(
                "Flooded Buildings Reduced",
                String(rec.exact.reducedFloodedBuildings),
                rec.exact.reducedFloodedBuildings > 0
            )
        );
        grid.appendChild(
            buildMetric(
                "Critical Sites Reduced",
                String(rec.exact.reducedFloodedCritical),
                rec.exact.reducedFloodedCritical > 0
            )
        );
        grid.appendChild(buildMetric("Marginal BCR", formatBcr(rec.benefitCostRatio), rec.benefitCostRatio > 1));
        card.appendChild(grid);

        if (rec.modelPrediction) {
            const evalBox = el("div", "fi-model-eval");
            evalBox.appendChild(
                el(
                    "div",
                    "",
                    `OpenVINO Prediction: ${formatCurrency(rec.modelPrediction.avoidedDamage)} avoided loss, ${rec.modelPrediction.reducedPopulationExposure.toFixed(1)} fewer exposed`
                )
            );
            evalBox.appendChild(
                el(
                    "div",
                    "",
                    `Simulator Verified: ${formatCurrency(rec.exact.avoidedDamage)} avoided loss, ${rec.exact.reducedPopulationExposure} fewer exposed`
                )
            );
            if (rec.predictionError) {
                evalBox.appendChild(
                    el(
                        "div",
                        "",
                        `Prediction Error: ${formatSignedCurrency(rec.predictionError.avoidedDamageError)} loss, ${rec.predictionError.populationExposureError >= 0 ? "+" : ""}${rec.predictionError.populationExposureError.toFixed(2)} people`
                    )
                );
            }
            if (inferenceInfo && typeof inferenceInfo.ms === "number") {
                evalBox.appendChild(
                    el(
                        "div",
                        "",
                        `Inference Latency: ${formatMs(inferenceInfo.ms)} (${inferenceInfo.runtime} ${inferenceInfo.device})`
                    )
                );
            }
            card.appendChild(evalBox);
        }

        card.appendChild(el("p", "fi-explanation", rec.explanation));

        const actionsRow = el("div", "fi-card-actions");
        if (rec.actions.length === 1) {
            const action = rec.actions[0];
            const locateBtn = el("button", "fi-btn-locate", "Locate");
            locateBtn.type = "button";
            locateBtn.addEventListener("click", () => handleLocate(rec, action));

            const inspectBtn = el("button", "fi-btn-inspect", "Inspect");
            inspectBtn.type = "button";
            inspectBtn.addEventListener("click", () => handleInspect(rec, action));

            actionsRow.appendChild(locateBtn);
            actionsRow.appendChild(inspectBtn);
        } else {
            const locateAllBtn = el("button", "fi-btn-locate", "Locate Pair");
            locateAllBtn.type = "button";
            locateAllBtn.addEventListener("click", () => handleLocate(rec, rec.actions[0]));
            actionsRow.appendChild(locateAllBtn);

            rec.actions.forEach((action, idx) => {
                const locBtn = el("button", "fi-btn-locate", `Locate ${idx + 1} (${action.row},${action.column})`);
                locBtn.type = "button";
                locBtn.addEventListener("click", () => handleLocate(rec, action));
                actionsRow.appendChild(locBtn);

                const inspBtn = el("button", "fi-btn-inspect", `Inspect ${idx + 1} (${action.row},${action.column})`);
                inspBtn.type = "button";
                inspBtn.addEventListener("click", () => handleInspect(rec, action));
                actionsRow.appendChild(inspBtn);
            });
        }
        card.appendChild(actionsRow);

        return card;
    }

    function renderDiagnostics(data) {
        const diag = document.getElementById("fi-diagnostics");
        const grid = document.getElementById("fi-diag-grid");
        if (!diag || !grid) return;
        grid.replaceChildren();

        const rows = [
            ["Selected Engine", data.requestedEngine === "openvino" ? "Intel OpenVINO Strategist" : "Simulation Strategist"],
            ["Runtime Used", data.inference ? data.inference.runtime : "Simulation only (JavaScript)"],
            ["Inference Device", data.inference ? data.inference.device : "None"],
            ["Candidate Actions Evaluated", String(data.counts?.individuals ?? 0)],
            ["Candidate Pairs Considered", `${data.counts?.pairs ?? 0} (${data.counts?.verifiedPairs ?? 0} verified)`],
            ["Exact Simulations Performed", String(data.counts?.exactSimulations ?? 0)],
            ["OpenVINO Batch Inference", data.inference ? formatMs(data.inference.ms) : "Not executed"],
            ["Total Generation Time", formatMs(data.elapsedMs)],
            ["Baseline Modeled Loss", formatCurrency(data.baseline?.totalLoss)],
            ["Baseline Affected People", String(data.baseline?.affectedPeople ?? 0)],
        ];

        rows.forEach(([label, val]) => {
            grid.appendChild(el("div", "", label));
            grid.appendChild(el("div", "fi-diag-val", val));
        });

        diag.classList.remove("is-hidden");
    }

    function renderResult(data) {
        clearRenderedResults();

        if (data.fallbackReason === "inference_unavailable") {
            setBanner(
                "fi-attribution-banner",
                "OpenVINO unavailable — using simulation-based recommendations.",
                true
            );
        } else if (data.actualEngine === "openvino") {
            const hasLearnedInTop = data.recommendations.some(r => r.source === "neural_verified");
            const msg = hasLearnedInTop
                ? `OpenVINO CPU inference assisted pair ranking (${formatMs(data.inference?.ms)}). All reported outcomes are verified by the game simulator.`
                : `OpenVINO CPU assisted pair-search (${formatMs(data.inference?.ms)}), while exact single-action simulation ranked higher in the top five. Individual actions come from exact simulation (not neural prediction).`;
            setBanner("fi-attribution-banner", msg, true);
        } else if (data.requestedEngine === "openvino" && data.fallbackReason === "no_legal_pairs") {
            setBanner(
                "fi-attribution-banner",
                "No affordable legal defense pairs under the current spending limit; single-action exact simulation used.",
                true
            );
        } else {
            setBanner(
                "fi-attribution-banner",
                `Simulation Strategist (${OBJECTIVE_LABELS[data.objective] || data.objective}): deterministic additive shortlisting with exact simulator verification (no neural inference executed).`,
                true
            );
        }

        const list = document.getElementById("fi-recommendations");
        const empty = document.getElementById("fi-empty-state");
        if (list) {
            if (!data.recommendations || data.recommendations.length === 0) {
                if (empty) empty.classList.remove("is-hidden");
            } else {
                if (empty) empty.classList.add("is-hidden");
                data.recommendations.forEach((rec, index) => {
                    list.appendChild(buildRecommendationCard(rec, `#${index + 1}`, data.inference));
                });
            }
        }

        const bestPairContainer = document.getElementById("fi-best-learned-pair");
        if (bestPairContainer && data.bestLearnedPair) {
            bestPairContainer.appendChild(
                el(
                    "div",
                    "fi-banner fi-banner-info",
                    "Best Verified Learned Pair (Outside Overall Top 5 — from same evaluated pool):"
                )
            );
            bestPairContainer.appendChild(
                buildRecommendationCard(data.bestLearnedPair, "Learned Pair", data.inference)
            );
            bestPairContainer.classList.remove("is-hidden");
        }

        renderDiagnostics(data);

        const bodyEl = document.querySelector("#fi-panel .fi-body");
        const attr = document.getElementById("fi-attribution-banner");
        if (bodyEl && attr) {
            bodyEl.scrollTop = Math.max(0, attr.offsetTop - bodyEl.offsetTop - 8);
        }
    }

    async function runAnalysis() {
        if (window.floodGamePlayMode === "manual") {
            setBanner("fi-error-banner", "Flood Intelligence is disabled in Manual Challenge mode.", true);
            return;
        }
        if (isAnalyzing) return;
        const bridge = getBridge();
        if (!bridge || !bridge.isReady()) {
            setBanner("fi-error-banner", "Launch a city simulation before running analysis.", true);
            return;
        }

        const state = bridge.getCurrentState();
        if (!state || !state.ready) {
            setBanner("fi-error-banner", "City simulation is still loading. Please wait.", true);
            return;
        }

        const objective = document.getElementById("fi-objective")?.value || "protect_people";
        const engine = document.getElementById("fi-engine")?.value || "deterministic";
        const capRaw = document.getElementById("fi-spending-cap")?.value;
        const spendingCap = capRaw === "" || capRaw === undefined ? state.remainingBudget : Number(capRaw);

        if (!Number.isFinite(spendingCap) || spendingCap < 0 || spendingCap > state.remainingBudget) {
            setBanner(
                "fi-error-banner",
                `Spending limit must be between $0 and ${formatCurrency(state.remainingBudget)}.`,
                true
            );
            return;
        }

        const requestRevision = state.stateRevision;
        const requestFingerprint = state.stateFingerprint;

        setBanner("fi-error-banner", "", false);
        setBanner("fi-stale-banner", "", false);
        setBanner("fi-action-status", "", false);
        pendingPairTracker = null;
        renderPairChecklistBanner();

        isAnalyzing = true;
        const analyzeBtn = document.getElementById("fi-analyze-btn");
        const loading = document.getElementById("fi-loading");
        if (analyzeBtn) analyzeBtn.disabled = true;
        if (loading) loading.classList.remove("is-hidden");

        try {
            const response = await fetch("/api/strategist/analyze", {
                method: "POST",
                mode: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    cityId: state.cityId,
                    stateRevision: requestRevision,
                    objective,
                    engine,
                    spendingCap,
                    state: {
                        floodThreshold: state.floodThreshold,
                        budgetGiven: state.budgetGiven,
                        remainingBudget: state.remainingBudget,
                        expenses: state.expenses,
                        stateRevision: state.stateRevision,
                        stateFingerprint: state.stateFingerprint,
                        scenario: state.scenario
                            ? {
                                  cityId: state.scenario.cityId,
                                  scenarioMode: state.scenario.scenarioMode,
                                  weatherPreset: state.scenario.weatherPreset,
                                  floodThreshold: state.scenario.floodThreshold,
                                  graphicsQuality: state.scenario.graphicsQuality,
                                  isCustomMap: state.scenario.isCustomMap,
                                  simulationStatus: state.scenario.simulationStatus,
                                  isFlooded: state.scenario.isFlooded,
                              }
                            : undefined,
                        metrics: state.metrics
                            ? {
                                  totalLoss: state.metrics.totalLoss,
                                  affectedPeople: state.metrics.affectedPeople,
                                  totalPeople: state.metrics.totalPeople,
                                  affectedBuildings: state.metrics.affectedBuildings,
                                  totalBuildings: state.metrics.totalBuildings,
                                  floodedCritical: state.metrics.floodedCritical,
                                  totalCritical: state.metrics.totalCritical,
                                  remainingBudget: state.metrics.remainingBudget,
                                  expenses: state.metrics.expenses,
                                  baselineUnmitigatedLoss: state.metrics.baselineUnmitigatedLoss,
                                  avoidedLoss: state.metrics.avoidedLoss,
                              }
                            : undefined,
                        changedTiles: state.changedTiles,
                        unsupportedChanges: state.unsupportedChanges,
                    },
                }),
            });

            const payload = await response.json().catch(() => ({}));
            const liveState = bridge.getCurrentState();

            if (
                !liveState ||
                !liveState.ready ||
                liveState.stateRevision !== requestRevision ||
                liveState.stateFingerprint !== requestFingerprint
            ) {
                currentResult = null;
                clearRenderedResults();
                setBanner(
                    "fi-stale-banner",
                    `City state changed while analysis was running (rev ${requestRevision} → ${liveState?.stateRevision ?? "?"}). Stale results were discarded. Click Analyze Current City to refresh.`,
                    true
                );
                return;
            }

            if (!response.ok) {
                currentResult = null;
                clearRenderedResults();
                setBanner("fi-error-banner", payload.error || `Analysis failed (${response.status}).`, true);
                return;
            }

            currentResult = {
                data: payload,
                stateRevision: requestRevision,
                stateFingerprint: requestFingerprint,
            };
            renderResult(payload);
            window.dispatchEvent(new CustomEvent("floodgame:analysis_complete", {
                detail: {
                    ok: true,
                    requestedEngine: payload.requestedEngine || engine,
                    actualEngine: payload.actualEngine,
                    fallbackReason: payload.fallbackReason || null,
                    inference: payload.inference || null,
                    elapsedMs: payload.elapsedMs || null,
                    recommendations: Array.isArray(payload.recommendations) ? payload.recommendations : []
                }
            }));
        } catch (err) {
            currentResult = null;
            clearRenderedResults();
            setBanner("fi-error-banner", "Unable to reach the FloodGame strategy service.", true);
        } finally {
            isAnalyzing = false;
            if (analyzeBtn) analyzeBtn.disabled = false;
            if (loading) loading.classList.add("is-hidden");
        }
    }

    function bindEvents() {
        const panel = document.getElementById("fi-panel");
        const toggleBtn = document.getElementById("fi-toggle-btn");
        const closeBtn = document.getElementById("fi-close-btn");
        const analyzeBtn = document.getElementById("fi-analyze-btn");
        const clearBtn = document.getElementById("fi-clear-highlights-btn");
        const capInput = document.getElementById("fi-spending-cap");
        const fullCapBtn = document.getElementById("fi-full-budget-btn");
        const exposureToggle = document.getElementById("fi-exposure-toggle");

        if (panel) {
            panel.addEventListener("wheel", e => e.stopPropagation(), { passive: true });
        }
        if (toggleBtn) {
            toggleBtn.addEventListener("click", () => window.toggleFloodIntelligence(true));
        }
        if (closeBtn) {
            closeBtn.addEventListener("click", () => window.toggleFloodIntelligence(false));
        }
        if (analyzeBtn) {
            analyzeBtn.addEventListener("click", runAnalysis);
        }
        if (clearBtn) {
            clearBtn.addEventListener("click", () => {
                const bridge = getBridge();
                if (bridge) bridge.clearHighlights();
                clearBtn.disabled = true;
                setBanner("fi-action-status", "Cleared intervention highlights.", true);
            });
        }
        if (capInput) {
            capInput.addEventListener("input", () => {
                userEditedSpendingCap = true;
                syncSpendingCapInput(false);
            });
        }
        if (fullCapBtn) {
            fullCapBtn.addEventListener("click", () => syncSpendingCapInput(true));
        }
        if (exposureToggle) {
            exposureToggle.addEventListener("change", () => {
                const bridge = getBridge();
                if (bridge && bridge.isReady()) {
                    bridge.setFloodExposureVisible(exposureToggle.checked);
                }
            });
        }

        window.addEventListener("floodgame:statechange", evt => {
            const detail = evt?.detail || {};
            const reason = detail.reason || "";
            const bridge = getBridge();

            if (reason === "simulation_ready") {
                if (toggleBtn && panel && panel.classList.contains("is-hidden")) {
                    if (window.floodGamePlayMode !== "manual") {
                        toggleBtn.classList.remove("is-hidden");
                    } else {
                        toggleBtn.classList.add("is-hidden");
                    }
                }
                userEditedSpendingCap = false;
                pendingPairTracker = null;
                renderPairChecklistBanner();
                syncSpendingCapInput(true);
                setBanner("fi-stale-banner", "", false);
                setBanner("fi-error-banner", "", false);
                if (exposureToggle) exposureToggle.checked = false;
                return;
            }

            if (reason === "map_or_scenario_change") {
                currentResult = null;
                pendingPairTracker = null;
                userEditedSpendingCap = false;
                clearRenderedResults();
                renderPairChecklistBanner();
                setBanner("fi-stale-banner", "", false);
                setBanner("fi-error-banner", "", false);
                if (exposureToggle) exposureToggle.checked = false;
                return;
            }

            syncSpendingCapInput(false);

            if (currentResult && detail.stateRevision !== currentResult.stateRevision) {
                const matchedPendingStep =
                    pendingPairTracker &&
                    pendingPairTracker.inspectedAction &&
                    detail.row === pendingPairTracker.inspectedAction.row &&
                    detail.column === pendingPairTracker.inspectedAction.column;

                if (!matchedPendingStep) {
                    pendingPairTracker = null;
                }
                invalidateRecommendations(detail.stateRevision);
                renderPairChecklistBanner();
            } else if (bridge && !bridge.isReady()) {
                currentResult = null;
                clearRenderedResults();
            }
        });
    }

    document.addEventListener("DOMContentLoaded", bindEvents);
})();
