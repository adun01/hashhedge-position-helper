// Hash Hedge Position Helper
// Adds margin calculator and auto-sync functionality

(function() {
  'use strict';

  const LOG_PREFIX = '[HH-Helper]';

  // Logging helper
  function log(...args) {
    console.log(LOG_PREFIX, ...args);
  }

  function logError(...args) {
    console.error(LOG_PREFIX, ...args);
  }

  log('Script starting...', {
    url: window.location.href,
    isIframe: window !== window.top,
    frameId: window.frameElement?.id || 'no-id'
  });

  let currentLeverage = 5; // Default leverage, will be updated from form
  // Hash Hedge fees: 0.01% maker, 0.03% taker - using taker as worst case
  const COMMISSION_PERCENT_ENTRY = 0.03; // Taker fee for entry
  const COMMISSION_PERCENT_EXIT = 0.03;  // Taker fee for exit

  let widgetInjected = false;
  let currentDialogType = null; // 'long' or 'short'

  // Parse number from formatted string (e.g., "87,459.9" -> 87459.9)
  function parseNumber(str) {
    if (!str) return 0;
    return parseFloat(str.toString().replace(/,/g, '')) || 0;
  }

  // Get leverage from form
  function getLeverageFromForm() {
    const leverageEl = document.querySelector('.leverage-row .text');
    if (leverageEl) {
      const text = leverageEl.textContent.trim(); // e.g. "5X" or "4X"
      const match = text.match(/(\d+)/);
      if (match) {
        return parseInt(match[1], 10);
      }
    }
    return null;
  }

  // Watch for leverage changes in form
  function watchLeverageChanges() {
    // Try to get leverage immediately
    const leverage = getLeverageFromForm();
    if (leverage) {
      currentLeverage = leverage;
      log('Got leverage from form:', currentLeverage);
      broadcastLeverage();
    }

    // Watch for changes with MutationObserver
    const observer = new MutationObserver(() => {
      const newLeverage = getLeverageFromForm();
      if (newLeverage && newLeverage !== currentLeverage) {
        currentLeverage = newLeverage;
        log('Leverage changed:', currentLeverage);
        broadcastLeverage();
      }
    });

    const leverageRow = document.querySelector('.leverage-row');
    if (leverageRow) {
      observer.observe(leverageRow, { childList: true, subtree: true, characterData: true });
      log('Watching leverage changes');
    }

    // Also periodically check and broadcast
    setInterval(() => {
      const newLeverage = getLeverageFromForm();
      if (newLeverage) {
        if (newLeverage !== currentLeverage) {
          currentLeverage = newLeverage;
          log('Leverage changed (periodic):', currentLeverage);
        }
        broadcastLeverage();
      }
    }, 1000);
  }

  // Broadcast leverage to other frames
  function broadcastLeverage() {
    const msg = { type: 'HH_LEVERAGE_UPDATE', leverage: currentLeverage };
    try {
      // Post to parent
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(msg, '*');
      }
      // Post to top
      if (window.top && window.top !== window) {
        window.top.postMessage(msg, '*');
      }
      // Broadcast to all iframes
      document.querySelectorAll('iframe').forEach(iframe => {
        try {
          iframe.contentWindow?.postMessage(msg, '*');
        } catch(e) {}
      });
    } catch(e) {}
  }

  // Update leverage display in widget
  function updateLeverageDisplay() {
    const leverageEl = document.querySelector('.hh-helper-leverage');
    if (leverageEl) {
      leverageEl.textContent = `${currentLeverage}x`;
    }
  }

  // Listen for leverage updates from other frames
  function listenForLeverageUpdates() {
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'HH_LEVERAGE_UPDATE') {
        const newLeverage = event.data.leverage;
        if (newLeverage && newLeverage !== currentLeverage) {
          currentLeverage = newLeverage;
          log('Received leverage update:', currentLeverage);
          updateLeverageDisplay();
          updateCalculations();
        }
      }

      // Receive available margin from order form frame
      if (event.data?.type === 'HH_HELPER_AVAILABLE_RESPONSE') {
        const newAvailable = event.data.available;
        if (newAvailable > 0 && newAvailable !== availableMargin) {
          availableMargin = newAvailable;
          log('Available margin updated:', availableMargin);
          const availableEl = document.getElementById('hh-available');
          const availableValueEl = document.getElementById('hh-available-value');
          if (availableEl && availableValueEl) {
            availableEl.style.display = 'block';
            availableValueEl.textContent = formatNumber(availableMargin, 2);
          }
        }
      }
    });
  }

  // Format number with commas
  function formatNumber(num, decimals = 2) {
    return num.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  // Get value from TradingView dialog input
  function getDialogValue(propertyId) {
    const input = document.querySelector(`input[data-property-id="${propertyId}"]`);
    return input ? parseNumber(input.value) : 0;
  }

  // Set value in TradingView dialog input
  function setDialogValue(propertyId, value) {
    const input = document.querySelector(`input[data-property-id="${propertyId}"]`);
    if (input) {
      input.value = typeof value === 'number' ? formatNumber(value) : value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  // Detect if Long or Short position dialog
  function detectDialogType() {
    const titleEl = document.querySelector('.ellipsis-e3jFxbHm');
    log('detectDialogType - titleEl:', titleEl, 'text:', titleEl?.textContent);
    if (!titleEl) return null;
    const title = titleEl.textContent.toLowerCase();
    if (title.includes('long')) return 'long';
    if (title.includes('short')) return 'short';
    return null;
  }

  // Get property ID prefix based on position type
  function getPropertyPrefix() {
    return currentDialogType === 'short' ? 'Risk/Rewardshort' : 'Risk/Rewardlong';
  }

  // Calculate position metrics
  function calculateMetrics(margin) {
    const prefix = getPropertyPrefix();
    const entryPrice = getDialogValue(`${prefix}EntryPrice`);
    const stopPrice = getDialogValue(`${prefix}StopLevelPrice`);
    const takePrice = getDialogValue(`${prefix}ProfitLevelPrice`);

    if (!entryPrice || !margin) {
      return null;
    }

    const positionSize = margin * currentLeverage;
    const quantity = positionSize / entryPrice;

    let stopLoss = 0;
    let takeProfit = 0;
    let riskRewardRatio = 0;

    if (currentDialogType === 'long') {
      // Long: lose when price goes down, profit when price goes up
      if (stopPrice && stopPrice < entryPrice) {
        const stopDiff = entryPrice - stopPrice;
        stopLoss = quantity * stopDiff;
      }
      if (takePrice && takePrice > entryPrice) {
        const takeDiff = takePrice - entryPrice;
        takeProfit = quantity * takeDiff;
      }
    } else {
      // Short: lose when price goes up, profit when price goes down
      if (stopPrice && stopPrice > entryPrice) {
        const stopDiff = stopPrice - entryPrice;
        stopLoss = quantity * stopDiff;
      }
      if (takePrice && takePrice < entryPrice) {
        const takeDiff = entryPrice - takePrice;
        takeProfit = quantity * takeDiff;
      }
    }

    // Calculate commission (entry + exit)
    const commissionEntry = positionSize * (COMMISSION_PERCENT_ENTRY / 100);
    const commissionExit = positionSize * (COMMISSION_PERCENT_EXIT / 100);
    const totalCommission = commissionEntry + commissionExit;

    // Calculate R:R without commission (clean, like on chart)
    if (stopLoss > 0 && takeProfit > 0) {
      riskRewardRatio = takeProfit / stopLoss;
    }

    // Net values after commission
    const netStopLoss = stopLoss + totalCommission;
    const netTakeProfit = takeProfit - totalCommission;

    return {
      entryPrice,
      stopPrice,
      takePrice,
      margin,
      positionSize,
      quantity,
      stopLoss: netStopLoss,      // Show with commission included
      takeProfit: netTakeProfit,  // Show with commission deducted
      riskRewardRatio,            // Clean R:R without commission
      commission: totalCommission
    };
  }

  let inputMode = localStorage.getItem('hh-helper-mode') || 'margin'; // 'margin' or 'risk'

  // Get available margin from order form via postMessage
  let availableMargin = 0;

  function requestAvailableMargin() {
    const msg = { type: 'HH_HELPER_GET_AVAILABLE' };
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(msg, '*');
      }
      if (window.top && window.top !== window) {
        window.top.postMessage(msg, '*');
      }
    } catch(e) {}
  }

  // Calculate margin from risk amount (how much you're willing to lose at SL)
  function calculateMarginFromRisk(riskAmount) {
    const prefix = getPropertyPrefix();
    const entryPrice = getDialogValue(`${prefix}EntryPrice`);
    const stopPrice = getDialogValue(`${prefix}StopLevelPrice`);

    if (!entryPrice || !stopPrice || !riskAmount) return null;

    let slDistancePercent;
    if (currentDialogType === 'long') {
      if (stopPrice >= entryPrice) return null;
      slDistancePercent = (entryPrice - stopPrice) / entryPrice;
    } else {
      if (stopPrice <= entryPrice) return null;
      slDistancePercent = (stopPrice - entryPrice) / entryPrice;
    }

    // Risk = margin * leverage * slDistancePercent + commission
    // Commission = margin * leverage * (COMMISSION_PERCENT_ENTRY + COMMISSION_PERCENT_EXIT) / 100
    // Risk = margin * leverage * (slDistancePercent + totalCommissionRate)
    // margin = Risk / (leverage * (slDistancePercent + totalCommissionRate))
    const totalCommissionRate = (COMMISSION_PERCENT_ENTRY + COMMISSION_PERCENT_EXIT) / 100;
    const denominator = currentLeverage * (slDistancePercent + totalCommissionRate);

    if (denominator <= 0) return null;

    return riskAmount / denominator;
  }

  // Create the helper widget HTML
  function createWidget() {
    const widget = document.createElement('div');
    widget.className = 'hh-helper-widget';
    widget.id = 'hh-helper-widget';

    widget.innerHTML = `
      <div class="hh-helper-title">
        Position Calculator
        <span class="hh-helper-leverage">${currentLeverage}x</span>
      </div>
      
      <div class="hh-helper-toggle-row">
        <button class="hh-helper-toggle-btn active" id="hh-mode-margin">Margin</button>
        <button class="hh-helper-toggle-btn" id="hh-mode-risk">Risk $</button>
      </div>
      
      <div class="hh-helper-row">
        <span class="hh-helper-label" id="hh-input-label">Margin (USDT)</span>
        <input type="text" class="hh-helper-input" id="hh-margin-input" placeholder="Enter margin...">
        <div class="hh-helper-available" id="hh-available" style="display:none">
          Max: <span id="hh-available-value">—</span> USDT
        </div>
      </div>
      
      <div class="hh-helper-results">
        <div class="hh-helper-result-row" id="hh-margin-row" style="display:none">
          <span class="hh-helper-result-label">Margin</span>
          <span class="hh-helper-result-value neutral" id="hh-calc-margin">—</span>
        </div>
        <div class="hh-helper-result-row">
          <span class="hh-helper-result-label">Position Size</span>
          <span class="hh-helper-result-value neutral" id="hh-position-size">—</span>
        </div>
        <div class="hh-helper-result-row">
          <span class="hh-helper-result-label">Quantity (BTC)</span>
          <span class="hh-helper-result-value neutral" id="hh-quantity">—</span>
        </div>
        <div class="hh-helper-divider"></div>
        <div class="hh-helper-result-row">
          <span class="hh-helper-result-label">Stop Loss</span>
          <span class="hh-helper-result-value loss" id="hh-stop-loss">—</span>
        </div>
        <div class="hh-helper-result-row">
          <span class="hh-helper-result-label">Take Profit</span>
          <span class="hh-helper-result-value profit" id="hh-take-profit">—</span>
        </div>
        <div class="hh-helper-result-row">
          <span class="hh-helper-result-label">Commission</span>
          <span class="hh-helper-result-value" style="color: #888" id="hh-commission">—</span>
        </div>
        <div class="hh-helper-rr">
          <div class="hh-helper-rr-label">Risk/Reward Ratio</div>
          <div class="hh-helper-rr-value" id="hh-rr-ratio">—</div>
        </div>
      </div>
      
      <button class="hh-helper-sync-btn" id="hh-sync-btn">
        Sync to Order Form
      </button>
      <div class="hh-helper-status" id="hh-status">✓ Synced successfully!</div>
    `;

    // Prevent clicks from closing the dialog
    widget.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    widget.addEventListener('click', (e) => {
      e.stopPropagation();
    });
    widget.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    widget.addEventListener('focusin', (e) => {
      e.stopPropagation();
    });

    return widget;
  }

  // Position widget next to dialog
  function positionWidget(widget, dialog) {
    const dialogRect = dialog.getBoundingClientRect();
    const widgetWidth = 280;
    const gap = 12;

    // Position to the left of dialog
    let left = dialogRect.left - widgetWidth - gap;

    // If not enough space on the left, position to the right
    if (left < 10) {
      left = dialogRect.right + gap;
    }

    // If still not enough space, position below
    if (left + widgetWidth > window.innerWidth - 10) {
      left = dialogRect.left;
      widget.style.top = (dialogRect.bottom + gap) + 'px';
    } else {
      widget.style.top = dialogRect.top + 'px';
    }

    widget.style.left = left + 'px';
  }

  // Update widget position when dialog moves
  function trackDialogPosition(widget, dialog) {
    let lastPos = { left: 0, top: 0 };

    const checkPosition = () => {
      if (!document.body.contains(dialog) || !document.body.contains(widget)) {
        return; // Stop tracking if either is removed
      }

      const style = dialog.style;
      const currentPos = {
        left: style.left,
        top: style.top,
        transform: style.transform
      };

      if (JSON.stringify(currentPos) !== JSON.stringify(lastPos)) {
        lastPos = currentPos;
        positionWidget(widget, dialog);
      }

      requestAnimationFrame(checkPosition);
    };

    checkPosition();
  }

  // Update widget calculations
  function updateCalculations() {
    const marginInput = document.getElementById('hh-margin-input');
    if (!marginInput) return;

    const inputValue = parseNumber(marginInput.value);
    let margin;

    if (inputMode === 'risk') {
      // Calculate margin from risk amount
      margin = calculateMarginFromRisk(inputValue);
      if (!margin && inputValue > 0) {
        // Can't calculate without SL — show hint
        const stopLossEl = document.getElementById('hh-stop-loss');
        if (stopLossEl) stopLossEl.textContent = 'Set SL first';
      }
    } else {
      margin = inputValue;
    }

    // Validate against available margin
    if (margin && availableMargin > 0 && margin > availableMargin) {
      margin = availableMargin;
      if (inputMode === 'margin') {
        marginInput.value = formatNumber(availableMargin, 2).replace(/,/g, '');
      }
    }

    const metrics = margin ? calculateMetrics(margin) : null;

    const positionSizeEl = document.getElementById('hh-position-size');
    const quantityEl = document.getElementById('hh-quantity');
    const stopLossEl = document.getElementById('hh-stop-loss');
    const takeProfitEl = document.getElementById('hh-take-profit');
    const commissionEl = document.getElementById('hh-commission');
    const rrRatioEl = document.getElementById('hh-rr-ratio');
    const calcMarginEl = document.getElementById('hh-calc-margin');
    const marginRowEl = document.getElementById('hh-margin-row');

    if (!metrics || !margin) {
      if (marginRowEl) marginRowEl.style.display = 'none';
      positionSizeEl.textContent = '—';
      quantityEl.textContent = '—';
      if (stopLossEl.textContent !== 'Set SL first') stopLossEl.textContent = '—';
      takeProfitEl.textContent = '—';
      commissionEl.textContent = '—';
      rrRatioEl.textContent = '—';
      return;
    }

    positionSizeEl.textContent = `$${formatNumber(metrics.positionSize)}`;
    quantityEl.textContent = formatNumber(metrics.quantity, 6);
    stopLossEl.textContent = metrics.stopLoss > 0 ? `-$${formatNumber(metrics.stopLoss)}` : '—';
    takeProfitEl.textContent = metrics.takeProfit > 0 ? `+$${formatNumber(metrics.takeProfit)}` : '—';
    commissionEl.textContent = `~$${formatNumber(metrics.commission)}`;

    // Show calculated margin row in risk mode
    if (inputMode === 'risk' && margin > 0 && marginRowEl && calcMarginEl) {
      marginRowEl.style.display = 'flex';
      calcMarginEl.textContent = `${formatNumber(margin, 2)} USDT`;
    } else if (marginRowEl) {
      marginRowEl.style.display = 'none';
    }

    if (metrics.riskRewardRatio > 0) {
      rrRatioEl.textContent = `1:${formatNumber(metrics.riskRewardRatio, 2)}`;
      rrRatioEl.style.color = metrics.riskRewardRatio >= 2 ? '#0ecb81' :
        metrics.riskRewardRatio >= 1 ? '#f0b90b' : '#f6465d';
    } else {
      rrRatioEl.textContent = '—';
    }
  }

  // Sync data to order form via postMessage to parent
  function syncToOrderForm() {
    log('syncToOrderForm called');
    const marginInput = document.getElementById('hh-margin-input');
    if (!marginInput) {
      log('No margin input found');
      return;
    }

    const inputValue = parseNumber(marginInput.value);
    let margin;

    if (inputMode === 'risk') {
      margin = calculateMarginFromRisk(inputValue);
      if (!margin) {
        log('Cannot calculate margin from risk — SL not set?');
        return;
      }
      // Round to 2 decimals
      margin = Math.floor(margin * 100) / 100;
    } else {
      margin = inputValue;
    }

    // Cap at available
    if (availableMargin > 0 && margin > availableMargin) {
      margin = availableMargin;
    }

    const metrics = calculateMetrics(margin);
    if (!metrics) {
      log('No metrics calculated');
      return;
    }

    log('Syncing metrics:', metrics);

    // Send data to parent window (cb.hashhedge.com) which contains the order form
    const syncData = {
      type: 'HH_HELPER_SYNC',
      data: {
        entryPrice: metrics.entryPrice,
        stopPrice: metrics.stopPrice,
        takePrice: metrics.takePrice,
        margin: margin,
        positionType: currentDialogType
      }
    };

    // Post to all parent levels
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(syncData, '*');
        log('Posted to parent');
      }
      if (window.parent?.parent && window.parent.parent !== window.parent) {
        window.parent.parent.postMessage(syncData, '*');
        log('Posted to grandparent');
      }
      if (window.top && window.top !== window) {
        window.top.postMessage(syncData, '*');
        log('Posted to top');
      }
    } catch (e) {
      logError('PostMessage error:', e);
    }

    // Show success status
    const status = document.getElementById('hh-status');
    if (status) {
      status.classList.add('show');
      setTimeout(() => status.classList.remove('show'), 2000);
    }
  }

  // Listen for sync messages (runs in parent frames)
  // Set input value for React controlled components
  function setReactInputValue(input, value) {
    const strValue = String(value);
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype, 'value'
    ).set;
    nativeSetter.call(input, strValue);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    log('setReactInputValue:', value, 'on', input.placeholder || input.className);
  }

  function setupSyncListener() {
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'HH_HELPER_SYNC') {
        log('Received sync message:', event.data);
        const { entryPrice, stopPrice, takePrice, margin, positionType } = event.data.data;

        // Find order form elements
        const priceInput = document.querySelector('input[placeholder="Please enter the price"]');
        const amountInput = document.querySelector('input[placeholder="Please enter the quantity"]');

        log('Found inputs:', { priceInput: !!priceInput, amountInput: !!amountInput });

        // Set price
        if (priceInput && entryPrice) {
          setReactInputValue(priceInput, entryPrice);
          log('Set price:', entryPrice);
        }

        // Set amount (margin) - retry after delay since Market mode resets it
        if (amountInput && margin) {
          setReactInputValue(amountInput, margin);
          log('Set amount:', margin);

          // Retry: Market mode resets the value, so set it again after React re-renders
          setTimeout(() => {
            const inp = document.querySelector('input[placeholder="Please enter the quantity"]');
            if (inp && inp.value !== String(margin)) {
              setReactInputValue(inp, margin);
              log('Re-set amount (retry 1):', margin);
            }
          }, 300);

          setTimeout(() => {
            const inp = document.querySelector('input[placeholder="Please enter the quantity"]');
            if (inp && inp.value !== String(margin)) {
              setReactInputValue(inp, margin);
              log('Re-set amount (retry 2):', margin);
            }
          }, 800);
        }

        // Enable TP/SL checkbox
        const tpslCheckbox = document.querySelector('.full_stop_left .uncheckbox');
        if (tpslCheckbox) {
          tpslCheckbox.click();
          log('Clicked TP/SL checkbox');
        }

        // Wait for TP/SL fields to appear, then fill them
        setTimeout(() => {
          const tpslInputs = document.querySelectorAll('.stop_simple input[placeholder="Please enter trigger price"]');
          log('Found TP/SL inputs:', tpslInputs.length);

          if (tpslInputs.length >= 2) {
            // First input is Take Profit
            if (takePrice) {
              setReactInputValue(tpslInputs[0], takePrice);
              log('Set TP:', takePrice);
            }

            // Second input is Stop Loss
            if (stopPrice) {
              setReactInputValue(tpslInputs[1], stopPrice);
              log('Set SL:', stopPrice);
            }
          }
        }, 500);
      }

      // Handle available margin request from widget
      if (event.data?.type === 'HH_HELPER_GET_AVAILABLE') {
        // Read available from the order form DOM
        const availableEl = document.querySelector('.dealcard-container .use-row .number-block');
        if (availableEl) {
          const text = availableEl.textContent; // e.g. "5166.37 USDT"
          const value = parseFloat(text.replace(/[^0-9.]/g, ''));
          if (value > 0) {
            // Broadcast back to all frames
            const msg = { type: 'HH_HELPER_AVAILABLE_RESPONSE', available: value };
            try {
              // Send to all iframes (widget lives in blob: iframe)
              document.querySelectorAll('iframe').forEach(iframe => {
                try { iframe.contentWindow?.postMessage(msg, '*'); } catch(e) {}
              });
              // Also broadcast up and down
              if (window.parent !== window) window.parent.postMessage(msg, '*');
              if (window.top !== window) window.top.postMessage(msg, '*');
            } catch(e) {}
            log('Sent available margin:', value);
          }
        }
      }
    });
    log('Sync listener setup complete');
  }

  // Inject widget into dialog
  function injectWidget() {
    log('injectWidget called');

    // Try multiple selectors for dialog
    const selectors = [
      '.dialog-qyCw0PaN[data-dialog-name="Long Position"]',
      '.dialog-qyCw0PaN[data-dialog-name="Short Position"]',
      '.dialog-qyCw0PaN',
      '[data-dialog-name="Long Position"]',
      '[data-dialog-name="Short Position"]',
      '[data-name="source-properties-editor"]',
      '.dialog-b8SxMnzX'
    ];

    let dialog = null;
    for (const selector of selectors) {
      dialog = document.querySelector(selector);
      if (dialog) {
        log('Found dialog with selector:', selector);
        break;
      }
    }

    if (!dialog) {
      log('No dialog found. All dialogs on page:', document.querySelectorAll('[class*="dialog"]'));
      log('All elements with data-dialog-name:', document.querySelectorAll('[data-dialog-name]'));
      return false;
    }

    // Check if already injected
    if (document.getElementById('hh-helper-widget')) {
      log('Widget already injected');
      return true;
    }

    currentDialogType = detectDialogType();
    log('Detected dialog type:', currentDialogType);
    if (!currentDialogType) {
      log('Not a Long/Short Position dialog, skipping widget injection');
      return false;
    }

    // Create widget and add to body (not inside dialog)
    log('Creating widget...');
    const widget = createWidget();
    document.body.appendChild(widget);

    // Position widget next to dialog
    positionWidget(widget, dialog);

    // Track dialog position changes
    trackDialogPosition(widget, dialog);

    log('Widget inserted and positioned!');

    // Add event listeners
    const marginInput = document.getElementById('hh-margin-input');
    if (marginInput) {
      marginInput.addEventListener('input', updateCalculations);
      log('Margin input listener added');
    }

    // Toggle mode buttons
    const modeMarginBtn = document.getElementById('hh-mode-margin');
    const modeRiskBtn = document.getElementById('hh-mode-risk');
    const inputLabel = document.getElementById('hh-input-label');

    if (modeMarginBtn && modeRiskBtn) {
      // Apply saved mode on init
      if (inputMode === 'risk') {
        modeRiskBtn.classList.add('active');
        modeMarginBtn.classList.remove('active');
        inputLabel.textContent = 'Risk Amount (USDT)';
        marginInput.placeholder = 'Max loss at SL...';
      }

      modeMarginBtn.addEventListener('click', () => {
        inputMode = 'margin';
        localStorage.setItem('hh-helper-mode', 'margin');
        modeMarginBtn.classList.add('active');
        modeRiskBtn.classList.remove('active');
        inputLabel.textContent = 'Margin (USDT)';
        marginInput.placeholder = 'Enter margin...';
        marginInput.value = '';
        updateCalculations();
      });
      modeRiskBtn.addEventListener('click', () => {
        inputMode = 'risk';
        localStorage.setItem('hh-helper-mode', 'risk');
        modeRiskBtn.classList.add('active');
        modeMarginBtn.classList.remove('active');
        inputLabel.textContent = 'Risk Amount (USDT)';
        marginInput.placeholder = 'Max loss at SL...';
        marginInput.value = '';
        updateCalculations();
      });
    }

    // Request available margin
    requestAvailableMargin();
    // Refresh periodically
    setInterval(requestAvailableMargin, 5000);

    const syncBtn = document.getElementById('hh-sync-btn');
    if (syncBtn) {
      syncBtn.addEventListener('click', syncToOrderForm);
      log('Sync button listener added');
    }

    // Listen for changes in dialog inputs
    const dialogInputs = dialog.querySelectorAll('input[data-property-id]');
    log('Found dialog inputs:', dialogInputs.length);
    dialogInputs.forEach(input => {
      input.addEventListener('input', updateCalculations);
      input.addEventListener('change', updateCalculations);
    });

    // Initial calculation
    updateCalculations();

    return true;
  }

  // Remove widget when dialog closes
  function removeWidget() {
    const widget = document.getElementById('hh-helper-widget');
    if (widget) {
      widget.remove();
    }
    widgetInjected = false;
  }

  // Observer for dialog appearance
  function setupObserver() {
    log('Setting up MutationObserver...');

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        // Check for added nodes (dialog opening)
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            const isDialog = node.matches?.('[class*="dialog"]') || node.querySelector?.('[class*="dialog"]');
            if (isDialog) {
              log('Dialog-like element added to DOM:', node);
              setTimeout(() => {
                widgetInjected = injectWidget();
                log('Injection result:', widgetInjected);
              }, 100);
            }
          }
        }

        // Check for removed nodes (dialog closing)
        for (const node of mutation.removedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.matches?.('.dialog-qyCw0PaN') || node.querySelector?.('.dialog-qyCw0PaN')) {
              log('Dialog removed from DOM');
              removeWidget();
            }
          }
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
    log('MutationObserver attached to body');

    // Also check periodically for dialog (backup)
    setInterval(() => {
      const dialogSelectors = [
        '.dialog-qyCw0PaN',
        '[data-dialog-name*="Position"]',
        '[data-name="source-properties-editor"]'
      ];

      for (const selector of dialogSelectors) {
        const dialog = document.querySelector(selector);
        if (dialog && !document.getElementById('hh-helper-widget')) {
          log('Periodic check found dialog with selector:', selector);
          widgetInjected = injectWidget();
          break;
        }
      }
    }, 1000);
    log('Periodic check interval started');
  }

  // Initialize
  function init() {
    log('=== Hash Hedge Position Helper Initializing ===');
    log('Window location:', window.location.href);
    log('Is iframe:', window !== window.top);
    log('Document readyState:', document.readyState);
    log('Body exists:', !!document.body);

    if (!document.body) {
      log('No body yet, waiting...');
      setTimeout(init, 100);
      return;
    }

    // Setup sync listener on all frames (to receive messages from blob iframe)
    setupSyncListener();

    // Listen for leverage updates from other frames
    listenForLeverageUpdates();

    // Watch for leverage changes in form (if form exists in this frame)
    watchLeverageChanges();

    setupObserver();

    // Try to inject immediately if dialog is already open
    setTimeout(() => {
      log('Attempting immediate injection...');
      const result = injectWidget();
      log('Immediate injection result:', result);
    }, 1000);
  }

  // Wait for page to be ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();