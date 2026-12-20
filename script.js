document.addEventListener('DOMContentLoaded', async () => {
  const assetGrid = document.getElementById('assetGrid');
  const marketTableBody = document.getElementById('marketTableBody');
  const chartCanvas = document.getElementById('marketCanvas');
  const chartTitle = document.getElementById('marketChartTitle');
  const chartButtons = document.querySelectorAll('.chart-toggle button');
  const watchlist = document.getElementById('watchlist');
  const marketCapStat = document.getElementById('marketCapStat');
  const volumeStat = document.getElementById('volumeStat');
  const dominanceStat = document.getElementById('dominanceStat');
  const priceLabel = document.getElementById('price');
  const marketSearch = document.getElementById('marketSearch');
  const filterButtons = document.querySelectorAll('.filter-chip');
  const positionsCandleChart = document.getElementById('positionsCandleChart');
  const positionsChartTitle = document.getElementById('positionsChartTitle');
  const positionsChartPrice = document.getElementById('positionsChartPrice');
  const positionsChartStatus = document.getElementById('positionsChartStatus');
  const positionsChartWrap = document.querySelector('.positions-chart-wrap');
  const positionsChartResizer = document.getElementById('positionsChartResizer');
  const positionsMarketSelect = document.getElementById('positionsMarketSelect');
  const positionsTimeSelect = document.getElementById('positionsTimeSelect');
  const positionsToolsButton = document.getElementById('positionsToolsButton');
  const positionsToolsOptions = document.getElementById('positionsToolsOptions');
  const positionsBuyButton = document.getElementById('positionsBuyButton');
  const positionsSellButton = document.getElementById('positionsSellButton');
  const positionsChartBuyButton = document.getElementById('positionsChartBuyButton');
  const positionsChartSellButton = document.getElementById('positionsChartSellButton');
  const positionsAdvancedButton = document.getElementById('positionsAdvancedButton');
  const positionsOrderQuantity = document.getElementById('positionsOrderQuantity');
  const positionsOrderEstimate = document.getElementById('positionsOrderEstimate');
  const positionsList = document.getElementById('positionsList');
  const ordersList = document.getElementById('ordersList');
  const paperBalance = document.getElementById('paperBalance');

  if (positionsAdvancedButton) {
    const syncAdvancedTradingLink = () => {
      const symbol = (positionsMarketSelect?.value || 'BTC').toUpperCase();
      positionsAdvancedButton.href = `advanced-trading.html?symbol=${encodeURIComponent(symbol)}`;
    };
    positionsAdvancedButton.addEventListener('click', () => positionsAdvancedButton.setAttribute('aria-pressed', 'true'));
    positionsMarketSelect?.addEventListener('change', syncAdvancedTradingLink);
    syncAdvancedTradingLink();
  }

  if (!assetGrid && !marketTableBody && !chartCanvas) {
    return;
  }

  if (typeof window.makingsAuthInitialized === 'boolean' && !window.makingsAuthInitialized) {
    await new Promise((resolve) => {
      const timeout = window.setTimeout(resolve, 3000);
      document.addEventListener('makings:auth-ready', () => {
        window.clearTimeout(timeout);
        resolve();
      }, { once: true });
    });
  }

  const marketConfig = {
    ids: [
      'bitcoin',
      'ethereum',
      'ripple',
      'solana',
      'dogecoin',
      'cardano',
      'binancecoin',
      'tron',
      'tether',
      'usd-coin'
    ],
    currency: 'usd',
    refreshMs: 30000,
    selectedSymbol: 'XRP',
    selectedFilter: 'all',
    searchText: ''
  };

  let assets = [];
  const accountStorageKey = (key) => window.makingsAccountStorageKey?.(key) || key;
  const marketPositionsKey = accountStorageKey('makingsPositionMarketPositions');
  const marketOrdersKey = accountStorageKey('makingsPaperOrders');
  const marketBalanceKey = accountStorageKey('makingsPositionMarketBalance');
  const chartPreferencesKey = accountStorageKey('makingsTradeChartPreferences');
  let marketPositions = JSON.parse(localStorage.getItem(marketPositionsKey) || '[]');
  let marketOrders = JSON.parse(localStorage.getItem(marketOrdersKey) || '[]');
  const savedMarketBalance = localStorage.getItem(marketBalanceKey);
  let marketBalance = savedMarketBalance === null ? 10000 : Number(savedMarketBalance);
  if (!Number.isFinite(marketBalance) || marketBalance < 0) marketBalance = 10000;
  let savedChartPreferences = {};
  try {
    savedChartPreferences = JSON.parse(localStorage.getItem(chartPreferencesKey) || '{}');
  } catch (_) {}
  let positionsChartTools = {
    ...savedChartPreferences,
    indicators: Array.isArray(savedChartPreferences.indicators) ? savedChartPreferences.indicators : [],
    candleStyle: savedChartPreferences.candleStyle || { bodyWidth: 58, wickWidth: 1 },
    chartType: ['candles', 'bars', 'line', 'area'].includes(savedChartPreferences.chartType) ? savedChartPreferences.chartType : 'candles',
    scale: ['linear', 'logarithmic', 'percentage'].includes(savedChartPreferences.scale) ? savedChartPreferences.scale : 'linear',
    visibleCandles: Math.max(24, Math.min(500, Number(savedChartPreferences.visibleCandles) || 180)),
    candleOffset: Math.max(0, Number(savedChartPreferences.candleOffset) || 0),
    indicatorPanes: savedChartPreferences.indicatorPanes === true,
    showRiskLevels: savedChartPreferences.showRiskLevels !== false
  };
  const tickerPairs = { BTC: 'btcusdt', ETH: 'ethusdt', XRP: 'xrpusdt', SOL: 'solusdt', DOGE: 'dogeusdt', ADA: 'adausdt', BNB: 'bnbusdt', TRX: 'trxusdt', USDC: 'usdcusdt' };
  let tickerSocket = null;
  let tickerSymbol = '';
  let tickerRetryTimer = null;
  const binanceApiBases = ['https://data-api.binance.vision', 'https://api.binance.com'];
  const binanceSocketBases = ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443'];
  let chartInterval = ['1s', '1m', '5m', '15m', '1h', '4h', '1d', '1w'].includes(savedChartPreferences.interval)
    ? savedChartPreferences.interval
    : '1m';
  let positionCandles = [];
  let candleSocket = null;
  let candleRetryTimer = null;
  let candleRequestVersion = 0;
  let candleStreamKey = '';
  let candleLoading = false;

  function getSelectedAsset() {
    return assets.find((asset) => asset.symbol.toUpperCase() === marketConfig.selectedSymbol);
  }

  async function fetchBinanceData(path) {
    let lastError;
    for (const base of binanceApiBases) {
      try {
        const response = await fetch(`${base}${path}`);
        if (!response.ok) throw new Error(`Market data request failed (${response.status})`);
        return await response.json();
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('Market data unavailable');
  }

  function connectLiveTicker(symbol, hostIndex = 0) {
    const pair = tickerPairs[symbol];
    if (tickerSocket && tickerSymbol === symbol && tickerSocket.readyState <= WebSocket.OPEN) return;
    if (tickerRetryTimer) window.clearTimeout(tickerRetryTimer);
    if (tickerSocket) {
      tickerSocket.onclose = null;
      tickerSocket.close();
      tickerSocket = null;
    }
    tickerSymbol = symbol;
    if (!pair) {
      if (positionsChartStatus) positionsChartStatus.textContent = `Live streaming is unavailable for ${symbol}; showing the latest market snapshot.`;
      return;
    }

    if (positionsChartStatus) positionsChartStatus.textContent = `Connecting to the ${symbol} live price feed...`;
    const socketBase = binanceSocketBases[hostIndex % binanceSocketBases.length];
    const socket = new WebSocket(`${socketBase}/ws/${pair}@ticker`);
    tickerSocket = socket;
    socket.addEventListener('open', () => {
      if (tickerSocket === socket && positionsChartStatus && !tickerPairs[symbol]) positionsChartStatus.textContent = `${symbol} live price stream connected.`;
    });
    socket.addEventListener('message', (event) => {
      if (tickerSocket !== socket || marketConfig.selectedSymbol !== symbol) return;
      let price;
      try {
        price = Number(JSON.parse(event.data).c);
      } catch (error) {
        return;
      }
      if (!Number.isFinite(price) || price <= 0) return;

      let asset = getSelectedAsset();
      if (!asset) {
        asset = {
          id: `live-${symbol.toLowerCase()}`,
          name: symbol,
          symbol,
          current_price: price,
          market_cap: 0,
          total_volume: 0,
          price_change_percentage_24h: 0,
          sparkline_in_7d: { price: [price] }
        };
        assets.push(asset);
        renderAssetGrid();
        renderWatchlist();
      }
      asset.current_price = price;
      if (priceLabel) priceLabel.textContent = `${symbol}/USD ${formatCurrency(price)} · Live`;
      if (positionsChartPrice) positionsChartPrice.textContent = formatCurrency(price);
      if (positionsChartStatus && !tickerPairs[symbol]) positionsChartStatus.textContent = `${symbol} live price stream connected.`;
      renderPaperPositions();
    });
    socket.addEventListener('error', () => {
      if (tickerSocket === socket && positionsChartStatus) positionsChartStatus.textContent = `${symbol} live feed interrupted; reconnecting...`;
      socket.close();
    });
    socket.addEventListener('close', () => {
      if (tickerSocket !== socket) return;
      tickerSocket = null;
      if (positionsChartStatus) positionsChartStatus.textContent = `${symbol} live feed disconnected; reconnecting...`;
      tickerRetryTimer = window.setTimeout(() => connectLiveTicker(symbol, (hostIndex + 1) % binanceSocketBases.length), 5000);
    });
  }

  function getHeldQuantity(symbol) {
    return marketPositions.find((position) => position.symbol === symbol)?.quantity || 0;
  }

  function renderMarketOrderControls() {
    const asset = getSelectedAsset();
    const price = Number(asset?.current_price) || 0;
    const quantity = Number(positionsOrderQuantity?.value) || 0;
    if (positionsOrderEstimate) {
      positionsOrderEstimate.textContent = price && quantity > 0
        ? `Estimated total: ${formatCurrency(price * quantity)}`
        : 'Estimated total: --';
    }
    if (positionsBuyButton) positionsBuyButton.disabled = !price || quantity <= 0;
    if (positionsSellButton) positionsSellButton.disabled = !price || quantity <= 0 || getHeldQuantity(marketConfig.selectedSymbol) < quantity;
  }

  function renderPaperPositions() {
    if (positionsList) {
      positionsList.replaceChildren();
      if (!marketPositions.length) {
        positionsList.className = 'empty-state';
        positionsList.textContent = 'No open paper positions.';
      } else {
        positionsList.className = '';
        marketPositions.forEach((position) => {
          const row = document.createElement('div');
          row.className = 'position-row';
          const identity = document.createElement('div');
          const symbol = document.createElement('strong');
          symbol.textContent = position.symbol;
          const quantity = document.createElement('small');
          quantity.textContent = `${position.quantity.toLocaleString('en-US', { maximumFractionDigits: 8 })} units`;
          identity.append(symbol, quantity);
          const value = document.createElement('div');
          const mark = assets.find((asset) => asset.symbol.toUpperCase() === position.symbol)?.current_price || position.averagePrice;
          const marketValue = document.createElement('strong');
          marketValue.textContent = formatCurrency(position.quantity * mark);
          const entry = document.createElement('small');
          entry.textContent = `Average entry ${formatCurrency(position.averagePrice)}`;
          value.append(marketValue, entry);
          row.append(identity, value);
          positionsList.appendChild(row);
        });
      }
    }
    if (paperBalance) paperBalance.textContent = `${formatCurrency(marketBalance)} USDT`;
    renderMarketOrderControls();
  }

  function getOrderStatus(order) {
    const explicit = String(order.status || '').toUpperCase();
    if (explicit) return explicit;
    return String(order.type || 'MARKET').toUpperCase() === 'MARKET' ? 'FILLED' : 'OPEN';
  }

  function renderAdvancedOrdersTable(view = 'open') {
    const tableBody = document.getElementById('advancedOrdersTableBody');
    const empty = document.getElementById('advancedOrdersEmpty');
    const emptyText = document.getElementById('advancedOrdersEmptyText');
    const openCount = document.getElementById('advancedOpenOrdersCount');
    const cancelAll = document.getElementById('advancedCancelAllOrders');
    if (!tableBody) return;

    const openOrders = marketOrders.filter((order) => ['OPEN', 'PENDING', 'PARTIALLY_FILLED'].includes(getOrderStatus(order)));
    if (openCount) openCount.textContent = `(${openOrders.length})`;
    if (cancelAll) {
      cancelAll.disabled = openOrders.length === 0;
      cancelAll.title = openOrders.length ? `Cancel ${openOrders.length} open order${openOrders.length === 1 ? '' : 's'}` : 'There are no pending paper orders to cancel';
    }

    let rows = [];
    if (view === 'open') rows = openOrders;
    else if (view === 'history') rows = marketOrders;
    else if (view === 'trades' || view === 'market-trades' || view === 'my-trades') {
      rows = marketOrders.filter((order) => getOrderStatus(order) === 'FILLED');
    } else if (view === 'holdings') {
      rows = marketPositions.map((position) => ({
        symbol: position.symbol,
        side: 'HOLDING',
        type: 'SPOT',
        quantity: position.quantity,
        price: position.averagePrice,
        filled: position.quantity,
        time: position.time || Date.now(),
        status: 'OPEN'
      }));
    } else if (view === 'funds') {
      rows = [{
        symbol: 'USDT',
        side: 'AVAILABLE',
        type: 'BALANCE',
        quantity: marketBalance,
        price: 1,
        filled: marketBalance,
        time: Date.now(),
        status: 'AVAILABLE'
      }];
    }

    tableBody.replaceChildren();
    if (!rows.length) {
      if (empty) empty.hidden = false;
      if (emptyText) {
        const labels = {
          open: 'You have no open orders.',
          history: 'You have no order history.',
          trades: 'You have no trade history.',
          'market-trades': 'You have no market trades.',
          'my-trades': 'You have no trade history.',
          funds: 'No fund activity.',
          holdings: 'You have no open holdings.'
        };
        emptyText.textContent = labels[view] || 'No records found.';
      }
      return;
    }

    if (empty) empty.hidden = true;
    rows.forEach((order) => {
      const row = document.createElement('tr');
      const date = new Date(order.time || Date.now());
      const quantity = Number(order.quantity) || 0;
      const price = Number(order.price) || 0;
      const filled = Number(order.filled ?? (getOrderStatus(order) === 'FILLED' ? quantity : 0));
      const values = [
        date.toLocaleString([], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
        `${String(order.symbol || 'USDT').toUpperCase()}/USDT`,
        String(order.type || 'MARKET').toUpperCase(),
        String(order.side || '--').toUpperCase(),
        formatCurrency(price),
        quantity.toLocaleString('en-US', { maximumFractionDigits: 8 }),
        '--',
        filled.toLocaleString('en-US', { maximumFractionDigits: 8 }),
        formatCurrency(quantity * price),
        '--',
        '--',
        '--',
        order.stopLoss || order.takeProfit
          ? `SL ${order.stopLoss ? formatCurrency(order.stopLoss) : '--'} / TP ${order.takeProfit ? formatCurrency(order.takeProfit) : '--'}`
          : '--',
        getOrderStatus(order) === 'FILLED' ? 'Filled' : getOrderStatus(order)
      ];
      values.forEach((value) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      });
      tableBody.appendChild(row);
    });
  }

  function setupAdvancedOrdersFooter() {
    const tabs = document.querySelectorAll('[data-orders-view]');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((item) => item.setAttribute('aria-selected', String(item === tab)));
        renderAdvancedOrdersTable(tab.dataset.ordersView || 'open');
      });
    });

    document.getElementById('advancedCancelAllOrders')?.addEventListener('click', () => {
      const remaining = marketOrders.filter((order) => !['OPEN', 'PENDING', 'PARTIALLY_FILLED'].includes(getOrderStatus(order)));
      const canceledCount = marketOrders.length - remaining.length;
      marketOrders = remaining;
      localStorage.setItem(marketOrdersKey, JSON.stringify(marketOrders));
      renderPaperOrders();
      renderAdvancedOrdersTable('open');
      if (positionsChartStatus) positionsChartStatus.textContent = canceledCount ? `Canceled ${canceledCount} open paper order${canceledCount === 1 ? '' : 's'}.` : 'There are no open paper orders.';
    });

    document.getElementById('advancedHideOtherPairs')?.addEventListener('change', (event) => {
      const tableBody = document.getElementById('advancedOrdersTableBody');
      if (!tableBody) return;
      tableBody.querySelectorAll('tr').forEach((row) => {
        if (!event.target.checked) row.hidden = false;
        else row.hidden = !row.children[1]?.textContent.startsWith(`${marketConfig.selectedSymbol}/`);
      });
    });

    renderAdvancedOrdersTable('open');
  }

  function renderPaperOrders() {
    const activeOrdersTab = document.querySelector('[data-orders-view][aria-selected="true"]');
    renderAdvancedOrdersTable(activeOrdersTab?.dataset.ordersView || 'open');
    if (!ordersList) return;
    ordersList.replaceChildren();
    if (!marketOrders.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Your paper orders will appear here.';
      ordersList.appendChild(empty);
      return;
    }
    marketOrders.slice(0, 8).forEach((order) => {
      const row = document.createElement('div');
      row.className = 'order-row';
      const description = document.createElement('span');
      const side = document.createElement('strong');
      side.className = order.side === 'BUY' ? 'trend-up' : 'trend-down';
      side.textContent = order.side;
      description.append(side, ` ${order.symbol} `);
      const execution = document.createElement('span');
      execution.textContent = `${order.quantity} @ ${formatCurrency(order.price)}`;
      const time = document.createElement('time');
      time.textContent = new Date(order.time).toLocaleTimeString();
      row.append(description, execution, time);
      ordersList.appendChild(row);
    });
  }

  function placePositionMarketOrder(side) {
    const asset = getSelectedAsset();
    const price = Number(asset?.current_price) || 0;
    const quantity = Number(positionsOrderQuantity?.value);
    if (!price || !Number.isFinite(quantity) || quantity <= 0) {
      positionsChartStatus.textContent = 'Wait for a live market price and enter a valid quantity.';
      return;
    }

    const symbol = asset.symbol.toUpperCase();
    const total = price * quantity;
    const positionIndex = marketPositions.findIndex((position) => position.symbol === symbol);
    const position = marketPositions[positionIndex];
    if (side === 'BUY') {
      if (total > marketBalance) {
        positionsChartStatus.textContent = 'Insufficient paper balance for this order.';
        return;
      }
      marketBalance -= total;
      if (position) {
        position.averagePrice = ((position.averagePrice * position.quantity) + total) / (position.quantity + quantity);
        position.quantity += quantity;
      } else {
        marketPositions.push({ symbol, quantity, averagePrice: price });
      }
    } else {
      if (!position || quantity > position.quantity) {
        positionsChartStatus.textContent = 'Sell quantity exceeds your available position.';
        return;
      }
      marketBalance += total;
      position.quantity -= quantity;
      if (position.quantity < 0.000000005) marketPositions.splice(positionIndex, 1);
    }

    const order = { symbol, side, mode: 'spot', type: 'MARKET', quantity, price, filled: quantity, status: 'FILLED', time: Date.now() };
    marketOrders.unshift(order);
    marketOrders = marketOrders.slice(0, 100);
    localStorage.setItem(marketPositionsKey, JSON.stringify(marketPositions));
    localStorage.setItem(marketOrdersKey, JSON.stringify(marketOrders));
    localStorage.setItem(marketBalanceKey, String(marketBalance));
    window.dispatchEvent(new CustomEvent('makings:paper-storage-updated', { detail: { key: marketOrdersKey } }));
    positionsChartStatus.textContent = `Paper ${side.toLowerCase()} placed: ${quantity} ${symbol} at ${formatCurrency(price)}.`;
    renderPaperPositions();
    renderPaperOrders();
  }

  function savePositionsChartTools() {
    localStorage.setItem(chartPreferencesKey, JSON.stringify({
      ...savedChartPreferences,
      ...positionsChartTools,
      interval: chartInterval
    }));
  }

  function calculateIndicator(values, type, period) {
    const output = [];
    let previous = values[0];
    values.forEach((value, index) => {
      if (index < period - 1) {
        output.push(null);
        return;
      }
      if (type === 'ema') {
        const multiplier = 2 / (period + 1);
        previous = index === period - 1
          ? values.slice(0, period).reduce((sum, item) => sum + item, 0) / period
          : (value - previous) * multiplier + previous;
        output.push(previous);
        return;
      }
      output.push(values.slice(index - period + 1, index + 1).reduce((sum, item) => sum + item, 0) / period);
    });
    return output;
  }

  function calculateRsi(values, period = 14) {
    const output = Array(values.length).fill(null);
    if (values.length < period + 1) return output;
    let gains = 0;
    let losses = 0;
    for (let index = 1; index <= period; index += 1) {
      const change = values[index] - values[index - 1];
      if (change >= 0) gains += change;
      else losses -= change;
    }
    let averageGain = gains / period;
    let averageLoss = losses / period;
    for (let index = period; index < values.length; index += 1) {
      if (index > period) {
        const change = values[index] - values[index - 1];
        averageGain = ((averageGain * (period - 1)) + (change >= 0 ? change : 0)) / period;
        averageLoss = ((averageLoss * (period - 1)) + (change < 0 ? -change : 0)) / period;
      }
      output[index] = averageLoss === 0 ? 100 : 100 - (100 / (1 + averageGain / averageLoss));
    }
    return output;
  }

  function calculateAtr(candles, period = 14) {
    const ranges = candles.map((candle, index) => {
      if (!index) return candle.high - candle.low;
      const previousClose = candles[index - 1].close;
      return Math.max(candle.high - candle.low, Math.abs(candle.high - previousClose), Math.abs(candle.low - previousClose));
    });
    return ranges.map((_, index) => index + 1 < period ? null : ranges.slice(index + 1 - period, index + 1).reduce((sum, range) => sum + range, 0) / period);
  }

  function drawPositionsIndicatorPanes(candles) {
    const panes = document.getElementById('positionsIndicatorPanes');
    if (!panes || panes.hidden || candles.length < 2) return;
    const closes = candles.map((candle) => candle.close);
    const ema12 = calculateIndicator(closes, 'ema', 12);
    const ema26 = calculateIndicator(closes, 'ema', 26);
    const series = [
      [document.getElementById('positionsRsiPane'), 'RSI 14', calculateRsi(closes), 'rsi'],
      [document.getElementById('positionsMacdPane'), 'MACD 12/26', closes.map((_, index) => ema12[index] - ema26[index]), 'macd'],
      [document.getElementById('positionsAtrPane'), 'ATR 14', calculateAtr(candles), 'atr']
    ];
    series.forEach(([pane, label, values, mode]) => {
      if (!pane) return;
      const bounds = pane.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(160, bounds.width);
      const height = Math.max(70, bounds.height);
      pane.width = width * ratio;
      pane.height = height * ratio;
      const context = pane.getContext('2d');
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.fillStyle = '#080b10';
      context.fillRect(0, 0, width, height);
      context.fillStyle = '#ffffff';
      context.font = '10px Inter, sans-serif';
      context.fillText(label, 8, 12);
      const valid = values.filter(Number.isFinite);
      if (!valid.length) return;
      let minimum = Math.min(...valid);
      let maximum = Math.max(...valid);
      if (mode === 'rsi') { minimum = 0; maximum = 100; }
      if (mode === 'macd') { const spread = Math.max(Math.abs(minimum), Math.abs(maximum), 1); minimum = -spread; maximum = spread; }
      if (mode === 'atr') maximum = Math.max(maximum, minimum + 1);
      const span = maximum - minimum || 1;
      context.strokeStyle = mode === 'rsi' ? '#ff8b6a' : mode === 'macd' ? '#69d2ff' : '#f2b90b';
      context.lineWidth = 1.5;
      context.beginPath();
      let started = false;
      values.forEach((value, index) => {
        if (!Number.isFinite(value)) return;
        const x = index * width / Math.max(values.length - 1, 1);
        const y = height - 10 - ((value - minimum) / span) * (height - 24);
        if (!started) { context.moveTo(x, y); started = true; }
        else context.lineTo(x, y);
      });
      if (started) context.stroke();
    });
  }

  function getCustomCoins() {
    const savedCoins = JSON.parse(localStorage.getItem('customCoins') || '[]');
    const legacyCoin = JSON.parse(localStorage.getItem('createdCoin') || 'null');
    const coins = legacyCoin && !savedCoins.some((coin) => coin.symbol === legacyCoin.symbol)
      ? [...savedCoins, legacyCoin]
      : savedCoins;

    return coins.filter((coin) => coin.name && /^[A-Z0-9]{2,8}$/.test(coin.symbol));
  }

  function createCustomAsset(coin) {
    const seed = [...(coin.symbol + coin.name)].reduce((total, character) => total + character.charCodeAt(0), 0);
    const currentPrice = Math.max(0.01, (seed % 9000) / 100 + 1);
    const marketCap = Math.max(250000, (seed % 8000) * 1250);
    const change = ((seed % 170) - 85) / 10;
    const sparkline = Array.from({ length: 30 }, (_, index) => currentPrice * (1 + Math.sin(index / 3) * 0.03 + index * 0.001));

    return {
      id: `custom-${coin.symbol.toLowerCase()}`,
      name: coin.name,
      symbol: coin.symbol,
      current_price: currentPrice,
      market_cap: marketCap,
      total_volume: Math.round(marketCap * 0.08),
      market_cap_rank: null,
      price_change_percentage_24h: change,
      sparkline_in_7d: { price: sparkline },
      isCustom: true
    };
  }

  function getCustomAssets() {
    return getCustomCoins().map(createCustomAsset);
  }

  function addCustomMarketOptions(customAssets) {
    if (!positionsMarketSelect) return;
    customAssets.forEach((asset) => {
      if (positionsMarketSelect.querySelector(`option[value="${asset.symbol}"]`)) return;
      const option = document.createElement('option');
      option.value = asset.symbol;
      option.textContent = `${asset.symbol} / USD`;
      positionsMarketSelect.appendChild(option);
    });
  }

  function drawPositionsChart() {
    if (!positionsCandleChart) return;
    const bounds = positionsCandleChart.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(320, bounds.width);
    const height = Math.max(260, positionsCandleChart.clientHeight || 320);
    positionsCandleChart.width = width * ratio;
    positionsCandleChart.height = height * ratio;
    const context = positionsCandleChart.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = 'rgba(0, 0, 0, .2)';
    context.fillRect(0, 0, width, height);
    if (!positionCandles.length) return;
    const endIndex = positionCandles.length - positionsChartTools.candleOffset;
    const startIndex = Math.max(0, endIndex - positionsChartTools.visibleCandles);
    const candles = positionCandles.slice(startIndex, endIndex);
    if (!candles.length) return;
    const source = candles.map((candle) => candle.close);
    const padding = { top: 18, right: 72, bottom: 38, left: 12 };
    const volumeHeight = Math.min(46, Math.max(30, height * .14));
    const priceBottom = height - padding.bottom - volumeHeight;
    const priceHeight = priceBottom - padding.top;
    const basePrice = candles[0].close || 1;
    const transform = (value) => positionsChartTools.scale === 'logarithmic'
      ? Math.log(Math.max(value, Number.EPSILON))
      : positionsChartTools.scale === 'percentage' ? 100 * (value / basePrice - 1) : value;
    const inverse = (value) => positionsChartTools.scale === 'logarithmic'
      ? Math.exp(value)
      : positionsChartTools.scale === 'percentage' ? basePrice * (1 + value / 100) : value;
    const prices = candles.flatMap((candle) => [transform(candle.high), transform(candle.low)]);
    const span = Math.max(...prices) - Math.min(...prices) || 1;
    const min = Math.min(...prices) - span * .04;
    const max = Math.max(...prices) + span * .04;
    const xStep = (width - padding.left - padding.right) / Math.max(candles.length - 1, 1);
    const y = (value) => padding.top + ((max - transform(value)) / (max - min)) * priceHeight;
    const formatPrice = (value) => '$' + value.toLocaleString('en-US', { maximumFractionDigits: value < 1 ? 6 : 2 });
    const formatTime = (time) => new Date(time).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      ...(chartInterval === '1s' ? { second: '2-digit' } : {})
    });
    context.font = '11px Inter, sans-serif';
    context.strokeStyle = 'rgba(245, 245, 245, .12)';
    context.fillStyle = '#cfc5a2';
    for (let row = 0; row < 5; row += 1) {
      const scaledValue = max - (max - min) * row / 4;
      const value = inverse(scaledValue);
      const lineY = padding.top + priceHeight * row / 4;
      context.beginPath();
      context.moveTo(padding.left, lineY);
      context.lineTo(width - padding.right, lineY);
      context.stroke();
      context.fillText(positionsChartTools.scale === 'percentage' ? `${scaledValue >= 0 ? '+' : ''}${scaledValue.toFixed(2)}%` : formatPrice(value), width - padding.right + 8, lineY + 4);
    }
    const candleWidth = Math.max(4, xStep * (positionsChartTools.candleStyle.bodyWidth / 100));
    const maximumVolume = Math.max(...candles.map((candle) => Number(candle.volume) || 0), 1);
    candles.forEach((candle, index) => {
      const pointX = padding.left + index * xStep;
      const color = candle.close >= candle.open ? '#31d598' : '#ff6b7a';
      context.strokeStyle = color;
      context.fillStyle = color;
      context.beginPath();
      context.moveTo(pointX, y(candle.high));
      context.lineTo(pointX, y(candle.low));
      context.lineWidth = positionsChartTools.candleStyle.wickWidth;
      context.stroke();
      context.fillRect(pointX - candleWidth / 2, y(Math.max(candle.open, candle.close)), candleWidth, Math.max(2, Math.abs(y(candle.open) - y(candle.close))));
      const volumeBarHeight = ((Number(candle.volume) || 0) / maximumVolume) * volumeHeight;
      context.globalAlpha = .45;
      context.fillRect(pointX - candleWidth / 2, height - padding.bottom - volumeBarHeight, candleWidth, volumeBarHeight);
      context.globalAlpha = 1;
      if (index === 0 || index === candles.length - 1 || index % 9 === 0) context.fillText(formatTime(candle.time), pointX - 18, height - 12);
    });

    positionsChartTools.indicators.forEach((indicator) => {
      const values = calculateIndicator(source, indicator.type, indicator.period);
      context.beginPath();
      context.lineWidth = 2;
      context.strokeStyle = indicator.color;
      let started = false;
      values.forEach((value, index) => {
        if (value === null) return;
        const pointX = padding.left + index * xStep;
        const pointY = y(value);
        if (!started) {
          context.moveTo(pointX, pointY);
          started = true;
        } else {
          context.lineTo(pointX, pointY);
        }
      });
      if (started) context.stroke();
    });
    const latest = candles[candles.length - 1];
    const symbol = marketConfig.selectedSymbol.toUpperCase();
    marketOrders.filter((order) => String(order.symbol).toUpperCase() === symbol && Number(order.time) >= candles[0].time && Number(order.time) <= latest.time).slice(0, 30).forEach((order) => {
      let index = 0;
      candles.forEach((candle, candleIndex) => { if (candle.time <= Number(order.time)) index = candleIndex; });
      const x = padding.left + index * xStep;
      const markerY = y(Number(order.price) || candles[index].close);
      context.fillStyle = order.side === 'SELL' ? '#ff6b7a' : '#31d598';
      context.beginPath();
      context.moveTo(x, markerY + (order.side === 'SELL' ? -9 : 9));
      context.lineTo(x - 5, markerY + (order.side === 'SELL' ? -18 : 18));
      context.lineTo(x + 5, markerY + (order.side === 'SELL' ? -18 : 18));
      context.closePath();
      context.fill();
    });
    marketPositions.filter((position) => String(position.symbol).toUpperCase() === symbol).forEach((position) => {
      const entry = Number(position.averagePrice);
      const quantity = Number(position.quantity) || 0;
      const side = String(position.side || 'BUY').toUpperCase();
      const pnl = (latest.close - entry) * quantity * (side === 'SELL' ? -1 : 1);
      const levels = [[entry, '#f2b90b', 'Entry'], [Number(position.stopLoss), '#ff6b7a', 'SL'], [Number(position.takeProfit), '#31d598', 'TP']];
      levels.forEach(([price, color, label]) => {
        if (!(price > 0)) return;
        const lineY = y(price);
        context.save();
        context.strokeStyle = color;
        context.globalAlpha = .72;
        context.setLineDash([6, 4]);
        context.beginPath();
        context.moveTo(padding.left, lineY);
        context.lineTo(width - padding.right, lineY);
        context.stroke();
        context.globalAlpha = .8;
        context.fillStyle = color;
        context.fillRect(padding.left + 5, lineY - 9, 114, 18);
        context.globalAlpha = 1;
        context.fillStyle = '#101010';
        context.font = '600 10px Inter, sans-serif';
        context.fillText(`${label} ${formatPrice(price)}`, padding.left + 9, lineY + 3);
        context.restore();
      });
      if (entry > 0) {
        context.fillStyle = pnl >= 0 ? 'rgba(49, 213, 152, .85)' : 'rgba(255, 107, 122, .85)';
        context.fillRect(width - padding.right + 3, y(entry) + 10, padding.right - 6, 18);
        context.fillStyle = '#101010';
        context.font = '600 10px Inter, sans-serif';
        context.fillText(`PnL ${pnl >= 0 ? '+' : ''}${formatPrice(pnl)}`, width - padding.right + 7, y(entry) + 23);
      }
    });
    const asset = getSelectedAsset();
    if (asset && positionsChartTitle) positionsChartTitle.textContent = `${asset.symbol.toUpperCase()} / USD · ${chartInterval}`;
    if (positionsChartPrice) positionsChartPrice.textContent = formatPrice(latest.close);
    drawPositionsIndicatorPanes(candles);
  }

  function connectPositionCandleStream(symbol, interval, requestVersion, hostIndex = 0) {
    if (requestVersion !== candleRequestVersion) return;
    const pair = tickerPairs[symbol];
    if (!pair) return;
    const streamKey = `${symbol}:${interval}`;
    const socketBase = binanceSocketBases[hostIndex % binanceSocketBases.length];
    const socket = new WebSocket(`${socketBase}/ws/${pair}@kline_${interval}`);
    candleSocket = socket;
    socket.addEventListener('open', () => {
      if (candleSocket === socket && positionsChartStatus) positionsChartStatus.textContent = `Live ${symbol} ${interval} chart connected.`;
    });
    socket.addEventListener('message', (event) => {
      if (candleSocket !== socket || requestVersion !== candleRequestVersion) return;
      let kline;
      try {
        kline = JSON.parse(event.data).k;
      } catch (error) {
        return;
      }
      if (!kline) return;
      const candle = {
        time: Number(kline.t),
        open: Number(kline.o),
        high: Number(kline.h),
        low: Number(kline.l),
        close: Number(kline.c),
        volume: Number(kline.v) || 0
      };
      const lastCandle = positionCandles[positionCandles.length - 1];
      if (lastCandle?.time === candle.time) positionCandles[positionCandles.length - 1] = candle;
      else positionCandles.push(candle);
      positionCandles = positionCandles.slice(-36);
      drawPositionsChart();
    });
    socket.addEventListener('error', () => socket.close());
    socket.addEventListener('close', () => {
      if (candleSocket !== socket || requestVersion !== candleRequestVersion) return;
      candleSocket = null;
      if (positionsChartStatus) positionsChartStatus.textContent = `Live ${symbol} ${interval} chart disconnected; reconnecting...`;
      candleRetryTimer = window.setTimeout(() => {
        candleRetryTimer = null;
        if (candleStreamKey === streamKey) connectPositionCandleStream(symbol, interval, requestVersion, (hostIndex + 1) % binanceSocketBases.length);
      }, 5000);
    });
  }

  async function loadPositionCandles(symbol, interval) {
    const streamKey = `${symbol}:${interval}`;
    if (candleStreamKey === streamKey && (candleSocket || candleRetryTimer || candleLoading)) return;
    candleStreamKey = streamKey;
    const requestVersion = ++candleRequestVersion;
    candleLoading = true;
    if (candleRetryTimer) window.clearTimeout(candleRetryTimer);
    candleRetryTimer = null;
    if (candleSocket) {
      candleSocket.close();
      candleSocket = null;
    }
    positionCandles = [];
    drawPositionsChart();

    const pair = tickerPairs[symbol];
    if (!pair) {
      candleLoading = false;
      if (positionsChartStatus) positionsChartStatus.textContent = `Candlestick intervals are unavailable for ${symbol}.`;
      return;
    }
    if (positionsChartStatus) positionsChartStatus.textContent = `Loading ${symbol} ${interval} candles...`;
    try {
      const data = await fetchBinanceData(`/api/v3/klines?symbol=${pair.toUpperCase()}&interval=${interval}&limit=500`);
      if (requestVersion !== candleRequestVersion) return;
      positionCandles = data.map((item) => ({
        time: Number(item[0]),
        open: Number(item[1]),
        high: Number(item[2]),
        low: Number(item[3]),
        close: Number(item[4]),
        volume: Number(item[5]) || 0
      })).filter((candle) => [candle.time, candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite));
      positionsChartTools.candleOffset = Math.min(positionsChartTools.candleOffset, Math.max(0, positionCandles.length - positionsChartTools.visibleCandles));
      drawPositionsChart();
    } catch (error) {
      if (requestVersion !== candleRequestVersion) return;
      if (positionsChartStatus) positionsChartStatus.textContent = `Candle history unavailable; building the ${interval} chart from live candles...`;
    }
    if (requestVersion !== candleRequestVersion) return;
    candleLoading = false;
    connectPositionCandleStream(symbol, interval, requestVersion);
  }

  const formatCurrency = (value) => {
    if (value === null || value === undefined || Number.isNaN(value)) {
      return '$0.00';
    }

    const formatted = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: value >= 1000 ? 2 : value >= 1 ? 4 : 6
    }).format(value);

    return formatted;
  };

  const formatCompact = (value) => {
    if (!value) return '$0';
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      notation: 'compact',
      maximumFractionDigits: 2
    }).format(value);
  };

  const getPriceChangeClass = (value) => (value >= 0 ? 'trend-up' : 'trend-down');

  function getFilteredAssets() {
    const normalized = marketConfig.searchText.trim().toLowerCase();

    return assets.filter((asset) => {
      const symbol = asset.symbol.toLowerCase();
      const name = asset.name.toLowerCase();
      const matchesSearch = !normalized || symbol.includes(normalized) || name.includes(normalized);
      const matchesFilter =
        marketConfig.selectedFilter === 'all' ||
        (marketConfig.selectedFilter === 'layer1' && ['btc', 'eth', 'sol', 'ada', 'dot', 'avax'].includes(symbol)) ||
        (marketConfig.selectedFilter === 'meme' && ['doge', 'pepe', 'shib'].includes(symbol)) ||
        (marketConfig.selectedFilter === 'stable' && ['usdt', 'usdc'].includes(symbol));

      return matchesSearch && matchesFilter;
    });
  }

  function renderAssetGrid() {
    if (!assetGrid) return;

    const filteredAssets = getFilteredAssets();

    assetGrid.innerHTML = filteredAssets
      .slice(0, 6)
      .map((asset) => {
        const change = asset.price_change_percentage_24h ?? 0;
        return `
          <button class="asset-card ${asset.symbol.toUpperCase() === marketConfig.selectedSymbol ? 'is-selected' : ''}" type="button" data-symbol="${asset.symbol.toUpperCase()}">
            <span class="coin-rank">#${asset.market_cap_rank || '--'}</span>
            <h4>${asset.symbol.toUpperCase()}</h4>
            <p>${asset.name}</p>
            <strong>${formatCurrency(asset.current_price)}</strong>
            <small class="${getPriceChangeClass(change)}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</small>
          </button>
        `;
      })
      .join('');

    if (!filteredAssets.length) {
      assetGrid.innerHTML = `
        <div class="asset-card asset-card-fallback">
          <h4>No matches</h4>
          <p>Try another market filter or symbol.</p>
        </div>
      `;
    }

    assetGrid.querySelectorAll('.asset-card').forEach((card) => {
      card.addEventListener('click', () => {
        const symbol = card.dataset.symbol;
        setSelectedSymbol(symbol);
      });
    });
  }

  function renderWatchlist() {
    if (!watchlist) return;

    const topWatch = assets.slice(0, 4);
    watchlist.innerHTML = topWatch
      .map((asset) => {
        const change = asset.price_change_percentage_24h ?? 0;
        return `
          <li>
            <div>
              <strong>${asset.symbol.toUpperCase()}</strong><br />
              <small>${asset.name}</small>
            </div>
            <div>
              <strong>${formatCurrency(asset.current_price)}</strong><br />
              <small class="${getPriceChangeClass(change)}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</small>
            </div>
          </li>
        `;
      })
      .join('');
  }

  function renderMarketTable() {
    if (!marketTableBody) return;

    const filteredAssets = getFilteredAssets();

    marketTableBody.innerHTML = filteredAssets
      .slice(0, 8)
      .map((asset, index) => {
        const change = asset.price_change_percentage_24h ?? 0;
        return `
          <tr>
            <td>${index + 1}</td>
            <td>
              <span class="asset-cell">
                <span class="asset-badge">${asset.symbol.toUpperCase().slice(0, 1)}</span>
                <span>
                  <strong>${asset.symbol.toUpperCase()}</strong><br />
                  <small>${asset.name}</small>
                </span>
              </span>
            </td>
            <td>${formatCurrency(asset.current_price)}</td>
            <td class="${getPriceChangeClass(change)}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</td>
            <td>${formatCompact(asset.total_volume)}</td>
            <td>${formatCompact(asset.market_cap)}</td>
          </tr>
        `;
      })
      .join('');
  }

  function renderChart() {
    if (!chartCanvas || !assets.length) return;

    const asset = assets.find((item) => item.symbol.toUpperCase() === marketConfig.selectedSymbol) || assets[0];
    const ctx = chartCanvas.getContext('2d');
    const values = asset?.sparkline_in_7d?.price || Array.from({ length: 30 }, (_, index) => Math.sin(index / 3) * 120 + 25000 + index * 55);

    const width = chartCanvas.width;
    const height = chartCanvas.height;
    const padding = 24;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;

    ctx.clearRect(0, 0, width, height);
    const background = ctx.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, 'rgba(245, 245, 245, 0.10)');
    background.addColorStop(1, 'rgba(0, 0, 0, 0.20)');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    ctx.beginPath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#f5f5f5';
    ctx.shadowColor = 'rgba(245, 245, 245, 0.35)';
    ctx.shadowBlur = 12;

    values.forEach((value, index) => {
      const x = padding + (index / (values.length - 1)) * (width - padding * 2);
      const y = height - padding - ((value - min) / range) * (height - padding * 2);
      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });

    ctx.stroke();
    ctx.shadowBlur = 0;

    const lastX = padding + ((values.length - 1) / (values.length - 1)) * (width - padding * 2);
    const lastY = height - padding - ((values[values.length - 1] - min) / range) * (height - padding * 2);

    ctx.beginPath();
    ctx.fillStyle = '#f5f5f5';
    ctx.arc(lastX, lastY, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f5deb3';
    ctx.font = '600 14px Inter, sans-serif';
    ctx.fillText(`${asset.symbol.toUpperCase()} ${formatCurrency(asset.current_price)}`, padding, 24);
  }

  function setSelectedSymbol(symbol) {
    marketConfig.selectedSymbol = symbol;
    if (positionsMarketSelect && positionsMarketSelect.querySelector(`option[value="${symbol}"]`)) {
      positionsMarketSelect.value = symbol;
    }
    if (chartTitle) {
      const asset = assets.find((item) => item.symbol.toUpperCase() === symbol) || assets[0];
      chartTitle.textContent = asset ? `${asset.symbol.toUpperCase()} / USD live market` : `${symbol} / USD live market`;
    }

    chartButtons.forEach((button) => {
      const active = button.dataset.chartSymbol === symbol;
      button.classList.toggle('is-active', active);
    });

    renderAssetGrid();
    renderMarketTable();
    renderChart();
    drawPositionsChart();
    renderPaperPositions();
    const selectedAsset = getSelectedAsset();
    if (priceLabel && selectedAsset) priceLabel.textContent = `${symbol}/USD ${formatCurrency(selectedAsset.current_price)} · Connecting live feed`;
    connectLiveTicker(symbol);
    loadPositionCandles(symbol, chartInterval);
  }

  async function fetchLiveMarketData() {
    try {
      const response = await fetch(
        `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${marketConfig.currency}&ids=${marketConfig.ids.join(',')}&order=market_cap_desc&per_page=12&page=1&sparkline=true&price_change_percentage=24h`
      );

      if (!response.ok) {
        throw new Error('Unable to load market data');
      }

      const data = await response.json();
      assets = data.map((coin) => ({
        ...coin,
        symbol: coin.symbol.toUpperCase(),
        sparkline_in_7d: coin.sparkline_in_7d || { price: Array.from({ length: 30 }, (_, index) => Math.sin(index / 2) * 0.02 + coin.current_price) }
      }));
      const customAssets = getCustomAssets();
      assets = [...customAssets, ...assets.filter((asset) => !customAssets.some((customAsset) => customAsset.symbol === asset.symbol))];
      addCustomMarketOptions(customAssets);

      if (customAssets.length && marketConfig.selectedSymbol === 'XRP') {
        marketConfig.selectedSymbol = customAssets[customAssets.length - 1].symbol;
      }

      if (!assets.length) {
        return;
      }

      if (!assets.some((item) => item.symbol === marketConfig.selectedSymbol)) {
        marketConfig.selectedSymbol = assets[0].symbol;
      }

      const totalMarketCap = assets.reduce((sum, asset) => sum + (asset.market_cap || 0), 0);
      const totalVolume = assets.reduce((sum, asset) => sum + (asset.total_volume || 0), 0);
      const bitcoinShare = assets.find((asset) => asset.symbol === 'BTC')?.market_cap;
      const dominance = totalMarketCap && bitcoinShare ? (bitcoinShare / totalMarketCap) * 100 : 0;

      if (marketCapStat) marketCapStat.textContent = formatCompact(totalMarketCap);
      if (volumeStat) volumeStat.textContent = formatCompact(totalVolume);
      if (dominanceStat) dominanceStat.textContent = `BTC ${dominance.toFixed(0)}%`;

      renderWatchlist();
      renderAssetGrid();
      renderMarketTable();
      setSelectedSymbol(marketConfig.selectedSymbol);
    } catch (error) {
      console.error('Market data error:', error);
      try {
        const symbols = ['BTC', 'ETH', 'XRP', 'SOL', 'DOGE', 'ADA', 'BNB', 'TRX', 'USDC'];
        const tickers = await fetchBinanceData(`/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(symbols.map((symbol) => `${symbol}USDT`)))}`);
        const names = { BTC: 'Bitcoin', ETH: 'Ethereum', XRP: 'XRP', SOL: 'Solana', DOGE: 'Dogecoin', ADA: 'Cardano', BNB: 'BNB', TRX: 'TRON', USDC: 'USD Coin' };
        const fallbackAssets = tickers.map((ticker) => {
          const symbol = ticker.symbol.replace(/USDT$/, '');
          const currentPrice = Number(ticker.lastPrice);
          return {
            id: `binance-${symbol.toLowerCase()}`,
            name: names[symbol] || symbol,
            symbol,
            current_price: currentPrice,
            market_cap: 0,
            total_volume: Number(ticker.quoteVolume) || 0,
            market_cap_rank: null,
            price_change_percentage_24h: Number(ticker.priceChangePercent) || 0,
            sparkline_in_7d: { price: [currentPrice] }
          };
        }).filter((asset) => Number.isFinite(asset.current_price) && asset.current_price > 0);
        const customAssets = getCustomAssets();
        assets = [...customAssets, ...fallbackAssets.filter((asset) => !customAssets.some((customAsset) => customAsset.symbol === asset.symbol))];
        addCustomMarketOptions(customAssets);
        if (assets.length) {
          if (!assets.some((asset) => asset.symbol === marketConfig.selectedSymbol)) marketConfig.selectedSymbol = assets[0].symbol;
          renderWatchlist();
          renderAssetGrid();
          renderMarketTable();
          setSelectedSymbol(marketConfig.selectedSymbol);
          return;
        }
      } catch (fallbackError) {
        console.error('Binance market snapshot fallback failed:', fallbackError);
      }
      const customAssets = getCustomAssets();
      if (customAssets.length) {
        assets = customAssets;
        addCustomMarketOptions(customAssets);
        marketConfig.selectedSymbol = customAssets[0].symbol;
        renderWatchlist();
        renderAssetGrid();
        renderMarketTable();
        setSelectedSymbol(marketConfig.selectedSymbol);
        return;
      }
      if (tickerSocket?.readyState === WebSocket.OPEN && assets.length) {
        if (positionsChartStatus) positionsChartStatus.textContent = 'Market snapshot refresh failed; live prices continue streaming.';
        renderPaperPositions();
        return;
      }
      assets = [];
      if (priceLabel) priceLabel.textContent = 'Connecting to live price feed...';
      if (positionsChartPrice) positionsChartPrice.textContent = '--';
      if (positionsChartStatus) positionsChartStatus.textContent = 'Market snapshot unavailable. Connecting directly to the live price feed...';
      renderPaperPositions();
      if (assetGrid) {
        assetGrid.innerHTML = `
          <div class="asset-card asset-card-fallback">
            <h4>Market offline</h4>
            <p>Live crypto data is temporarily unavailable.</p>
          </div>
        `;
      }
    }
  }

  chartButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const symbol = button.dataset.chartSymbol;
      if (symbol) {
        setSelectedSymbol(symbol);
      }
    });
  });

  filterButtons.forEach((button) => {
    button.addEventListener('click', () => {
      marketConfig.selectedFilter = button.dataset.filter || 'all';
      filterButtons.forEach((chip) => chip.classList.toggle('is-active', chip === button));
      renderAssetGrid();
      renderMarketTable();
    });
  });

  if (marketSearch) {
    marketSearch.addEventListener('input', (event) => {
      marketConfig.searchText = event.target.value;
      renderAssetGrid();
      renderMarketTable();
    });
  }

  if (positionsMarketSelect) {
    positionsMarketSelect.addEventListener('change', (event) => {
      setSelectedSymbol(event.target.value);
      renderMarketOrderControls();
    });
  }
  if (positionsTimeSelect) {
    positionsTimeSelect.addEventListener('change', (event) => {
      chartInterval = event.target.value;
      loadPositionCandles(marketConfig.selectedSymbol, chartInterval);
    });
  }
  document.querySelectorAll('[data-chart-interval]').forEach((button) => {
    button.addEventListener('click', () => {
      chartInterval = button.dataset.chartInterval || '1m';
      positionsChartTools.interval = chartInterval;
      positionsChartTools.candleOffset = 0;
      document.querySelectorAll('[data-chart-interval]').forEach((item) => item.classList.toggle('is-active', item.dataset.chartInterval === chartInterval));
      const intervalLabel = document.querySelector('.positions-chart-interval-label');
      if (intervalLabel) intervalLabel.textContent = chartInterval.toUpperCase();
      savePositionsChartTools();
      loadPositionCandles(marketConfig.selectedSymbol, chartInterval);
    });
  });
  document.querySelectorAll('[data-trade-chart-scale]').forEach((button) => {
    button.addEventListener('click', () => {
      positionsChartTools.scale = button.dataset.tradeChartScale;
      document.querySelectorAll('[data-trade-chart-scale]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
      savePositionsChartTools();
      drawPositionsChart();
    });
  });
  document.getElementById('positionsIndicatorsToggle')?.addEventListener('click', (event) => {
    positionsChartTools.indicatorPanes = !positionsChartTools.indicatorPanes;
    const panes = document.getElementById('positionsIndicatorPanes');
    if (panes) panes.hidden = !positionsChartTools.indicatorPanes;
    event.currentTarget.setAttribute('aria-pressed', String(positionsChartTools.indicatorPanes));
    savePositionsChartTools();
    drawPositionsChart();
  });
  document.getElementById('positionsChartExportButton')?.addEventListener('click', () => {
    const link = document.createElement('a');
    link.download = `${marketConfig.selectedSymbol}-${chartInterval}-chart.png`;
    link.href = positionsCandleChart.toDataURL('image/png');
    link.click();
  });
  document.querySelectorAll('[data-chart-layout-action]').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.chartLayoutAction === 'save') {
        savePositionsChartTools();
        if (positionsChartStatus) positionsChartStatus.textContent = 'Chart layout saved to this account.';
        return;
      }
      try {
        const saved = JSON.parse(localStorage.getItem(chartPreferencesKey) || '{}');
        positionsChartTools = { ...positionsChartTools, ...saved };
        chartInterval = saved.interval || chartInterval;
        positionsChartTools.visibleCandles = Math.max(24, Math.min(500, Number(saved.visibleCandles) || 180));
        positionsChartTools.candleOffset = Math.max(0, Number(saved.candleOffset) || 0);
        const panes = document.getElementById('positionsIndicatorPanes');
        if (panes) panes.hidden = !positionsChartTools.indicatorPanes;
        document.querySelectorAll('[data-trade-chart-scale]').forEach((item) => item.setAttribute('aria-pressed', String(item.dataset.tradeChartScale === positionsChartTools.scale)));
        loadPositionCandles(marketConfig.selectedSymbol, chartInterval);
      } catch (_) {
        if (positionsChartStatus) positionsChartStatus.textContent = 'No saved chart layout is available for this account.';
      }
    });
  });
  const riskLevelsButton = document.getElementById('positionsRiskLevelButton');
  riskLevelsButton?.addEventListener('click', () => {
    positionsChartTools.showRiskLevels = !positionsChartTools.showRiskLevels;
    riskLevelsButton.setAttribute('aria-pressed', String(positionsChartTools.showRiskLevels));
    riskLevelsButton.setAttribute('aria-label', positionsChartTools.showRiskLevels ? 'Hide risk levels' : 'Show risk levels');
    savePositionsChartTools();
    drawPositionsChart();
  });
  positionsCandleChart?.addEventListener('wheel', (event) => {
    if (!positionCandles.length) return;
    event.preventDefault();
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      positionsChartTools.candleOffset = Math.max(0, Math.min(positionCandles.length - positionsChartTools.visibleCandles, positionsChartTools.candleOffset + Math.sign(event.deltaX) * 4));
    } else {
      const bounds = positionsCandleChart.getBoundingClientRect();
      const plotLeft = 12;
      const plotRight = 72;
      const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left - plotLeft) / Math.max(1, bounds.width - plotLeft - plotRight)));
      const previousCount = positionsChartTools.visibleCandles;
      const nextCount = Math.max(24, Math.min(positionCandles.length, Math.round(previousCount * Math.exp(event.deltaY * .001))));
      const previousEnd = positionCandles.length - positionsChartTools.candleOffset;
      const anchorIndex = previousEnd - previousCount + ratio * (previousCount - 1);
      const nextStart = anchorIndex - ratio * (nextCount - 1);
      positionsChartTools.visibleCandles = nextCount;
      positionsChartTools.candleOffset = Math.max(0, Math.min(positionCandles.length - nextCount, Math.round(positionCandles.length - nextStart - nextCount)));
    }
    savePositionsChartTools();
    drawPositionsChart();
  }, { passive: false });
  if (positionsOrderQuantity) positionsOrderQuantity.addEventListener('input', renderMarketOrderControls);

  document.querySelectorAll('[data-trade-order-side]').forEach((panel) => {
    const side = panel.dataset.tradeOrderSide;
    const amountInput = panel.querySelector('[data-order-amount]');
    const priceInput = panel.querySelector('[data-order-price]');
    const submitButton = panel.querySelector('.trade-order-submit');
    const syncChartSubmit = () => {
      if (!submitButton) return;
      const coinQuantity = Number(amountInput?.value) || 0;
      const price = Number(priceInput?.value) || Number(getSelectedAsset()?.current_price) || 0;
      submitButton.disabled = !(coinQuantity > 0 && price > 0);
      if (positionsOrderQuantity) positionsOrderQuantity.value = String(coinQuantity);
    };
    amountInput?.addEventListener('input', syncChartSubmit);
    priceInput?.addEventListener('input', syncChartSubmit);
    syncChartSubmit();
  });

  [
    [positionsBuyButton, 'BUY'],
    [positionsSellButton, 'SELL'],
    [positionsChartBuyButton, 'BUY'],
    [positionsChartSellButton, 'SELL']
  ].forEach(([button, side]) => {
    if (!button) return;
    button.addEventListener('click', () => {
      const panel = button.closest('[data-trade-order-side]') || button.closest('.advanced-chart-orderbar');
      const amountInput = panel?.querySelector('[data-order-amount]');
      const priceInput = panel?.querySelector('[data-order-price]');
      const coinQuantity = Number(amountInput?.value) || 0;
      const selectedPrice = Number(priceInput?.value) || Number(getSelectedAsset()?.current_price) || 0;
      if (coinQuantity > 0 && selectedPrice > 0) {
        if (positionsOrderQuantity) {
          positionsOrderQuantity.value = String(coinQuantity);
        }
      }
      placePositionMarketOrder(side);
    });
  });

  if (positionsToolsButton) {
    positionsToolsButton.addEventListener('click', () => {
      const isOpen = positionsToolsOptions.hidden;
      positionsToolsOptions.hidden = !isOpen;
      positionsToolsButton.setAttribute('aria-expanded', String(isOpen));
    });
  }

  if (positionsChartResizer && positionsChartWrap) {
    positionsChartResizer.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      positionsChartResizer.setPointerCapture(event.pointerId);
      const startX = event.clientX;
      const startY = event.clientY;
      const startWidth = positionsChartWrap.getBoundingClientRect().width;
      const startHeight = positionsChartWrap.getBoundingClientRect().height;
      const parentWidth = positionsChartWrap.parentElement.getBoundingClientRect().width;
      const resizeChart = (moveEvent) => {
        const nextWidth = Math.min(parentWidth, Math.max(320, startWidth + moveEvent.clientX - startX));
        const nextHeight = Math.min(720, Math.max(260, startHeight + moveEvent.clientY - startY));
        positionsChartWrap.style.width = `${nextWidth}px`;
        positionsChartWrap.style.height = `${nextHeight}px`;
        positionsChartWrap.style.minHeight = `${nextHeight}px`;
        drawPositionsChart();
      };
      const stopResize = () => {
        positionsChartResizer.removeEventListener('pointermove', resizeChart);
        positionsChartResizer.removeEventListener('pointerup', stopResize);
        positionsChartResizer.removeEventListener('pointercancel', stopResize);
      };
      positionsChartResizer.addEventListener('pointermove', resizeChart);
      positionsChartResizer.addEventListener('pointerup', stopResize);
      positionsChartResizer.addEventListener('pointercancel', stopResize);
    });
  }

  document.querySelectorAll('[data-chart-tool]').forEach((tool) => {
    tool.addEventListener('click', () => {
      positionsToolsOptions.hidden = true;
      positionsToolsButton.setAttribute('aria-expanded', 'false');
      if (tool.dataset.chartTool === 'import') {
        const imported = window.prompt('Paste indicator JSON');
        if (!imported) {
          positionsChartStatus.textContent = 'Indicator import cancelled.';
          return;
        }
        try {
          const indicator = JSON.parse(imported);
          if (!indicator.name || !['sma', 'ema'].includes(indicator.type)) throw new Error('Unsupported indicator');
          const period = Number(indicator.period);
          if (!Number.isInteger(period) || period < 2 || period > 100) throw new Error('Invalid period');
          positionsChartTools.indicators.push({ name: indicator.name, type: indicator.type, period, color: indicator.color || '#f3c969' });
          savePositionsChartTools();
          drawPositionsChart();
          positionsChartStatus.textContent = `${indicator.name} imported and drawn on the selected market.`;
        } catch (error) {
          positionsChartStatus.textContent = 'Import failed. Use JSON with name, type (sma or ema), period, and optional color.';
        }
      }
      if (tool.dataset.chartTool === 'create') {
        const name = window.prompt('Indicator name');
        const type = (window.prompt('Indicator type: sma or ema', 'sma') || '').toLowerCase();
        const period = Number(window.prompt('Period (2-100)', '20'));
        if (!name || !['sma', 'ema'].includes(type) || !Number.isInteger(period) || period < 2 || period > 100) {
          positionsChartStatus.textContent = 'Indicator creation cancelled or invalid.';
          return;
        }
        positionsChartTools.indicators.push({ name, type, period, color: '#ffb86b' });
        savePositionsChartTools();
        drawPositionsChart();
        positionsChartStatus.textContent = `${name} ${type.toUpperCase()} (${period}) is now drawn on the selected market.`;
      }
      if (tool.dataset.chartTool === 'custom-candles') {
        const bodyWidth = Number(window.prompt('Candle body width (10-90%)', String(positionsChartTools.candleStyle.bodyWidth)));
        const wickWidth = Number(window.prompt('Candle wick width (1-5px)', String(positionsChartTools.candleStyle.wickWidth)));
        if (!Number.isFinite(bodyWidth) || !Number.isFinite(wickWidth) || bodyWidth < 10 || bodyWidth > 90 || wickWidth < 1 || wickWidth > 5) {
          positionsChartStatus.textContent = 'Custom candlestick settings cancelled or invalid.';
          return;
        }
        positionsChartTools.candleStyle = { bodyWidth, wickWidth };
        savePositionsChartTools();
        drawPositionsChart();
        positionsChartStatus.textContent = `Custom candlesticks applied: ${bodyWidth}% body width and ${wickWidth}px wick width.`;
      }
    });
  });

  renderPaperPositions();
  renderPaperOrders();
  setupAdvancedOrdersFooter();
  connectLiveTicker(marketConfig.selectedSymbol);
  loadPositionCandles(marketConfig.selectedSymbol, chartInterval);
  fetchLiveMarketData();
  window.setInterval(fetchLiveMarketData, marketConfig.refreshMs);
  window.addEventListener('resize', drawPositionsChart);
});

document.addEventListener('DOMContentLoaded', () => {
  const terminal = document.getElementById('terminalChart');
  if (!terminal || !window.LightweightCharts) return;

  const ui = {
    symbol: document.getElementById('terminalSymbol'),
    timeframe: document.querySelectorAll('[data-timeframe]'),
    price: document.getElementById('terminalPrice'),
    change: document.getElementById('terminalChange'),
    status: document.getElementById('binanceConnection'),
    orderModeTitle: document.getElementById('orderModeTitle'),
    orderModePill: document.getElementById('orderModePill'),
    orderHint: document.getElementById('orderHint'),
    chartStatus: document.getElementById('terminalChartStatus'),
    orderForm: document.getElementById('terminalOrderForm'),
    orderType: document.getElementById('orderType'),
    orderPrice: document.getElementById('orderPrice'),
    quantity: document.getElementById('orderQuantity'),
    stopLoss: document.getElementById('stopLoss'),
    takeProfit: document.getElementById('takeProfit'),
    estimate: document.getElementById('orderEstimate'),
    positions: document.getElementById('positionsList'),
    orders: document.getElementById('ordersList'),
    balance: document.getElementById('paperBalance'),
    library: document.getElementById('indicatorLibrary'),
    activeIndicators: document.getElementById('activeIndicators'),
    builder: document.getElementById('openIndicatorBuilder'),
    clearOrders: document.getElementById('clearOrders'),
    indicatorPanel: document.getElementById('indicatorPanel'),
    indicatorButton: document.getElementById('indicatorButton'),
    marketCreateIndicator: document.getElementById('marketCreateIndicator'),
    closeIndicatorPanel: document.getElementById('closeIndicatorPanel'),
    indicatorSearch: document.getElementById('indicatorSearch')
  };
  const chartOptions = { layout: { background: { type: 'solid', color: '#101010' }, textColor: '#f5f5f5' }, grid: { vertLines: { color: 'rgba(245,245,245,.08)' }, horzLines: { color: 'rgba(245,245,245,.08)' } }, rightPriceScale: { borderColor: 'rgba(245,245,245,.18)' }, timeScale: { borderColor: 'rgba(245,245,245,.18)', timeVisible: true, secondsVisible: false }, crosshair: { mode: LightweightCharts.CrosshairMode.Normal } };
  const chart = LightweightCharts.createChart(terminal, chartOptions);
  const rsiChart = LightweightCharts.createChart(document.getElementById('terminalRsiChart'), chartOptions);
  const candleSeries = chart.addCandlestickSeries({ upColor: '#31d598', downColor: '#ff6b7a', borderVisible: false, wickUpColor: '#31d598', wickDownColor: '#ff6b7a' });
  const volumeSeries = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: '', scaleMargins: { top: .82, bottom: 0 }, color: 'rgba(49,213,152,.35)' });
  const rsiSeries = rsiChart.addLineSeries({ color: '#ff8b6a', lineWidth: 2, priceLineVisible: false, autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) });
  const overlaySeries = new Map();
  const resizeCharts = () => { chart.applyOptions({ width: terminal.clientWidth }); const rsiContainer = document.getElementById('terminalRsiChart'); rsiChart.applyOptions({ width: rsiContainer.clientWidth }); };
  window.addEventListener('resize', resizeCharts);
  const accountStorageKey = (key) => window.makingsAccountStorageKey?.(key) || key;
  const paperPositionsKey = accountStorageKey('makingsPaperPositions');
  const paperOrdersKey = accountStorageKey('makingsPaperOrders');
  const indicatorKey = accountStorageKey('makingsIndicators');
  const indicatorSettingsKey = accountStorageKey('makingsIndicatorSettings');
  const state = { symbol: ui.symbol.value, interval: '1m', mode: 'spot', side: 'BUY', price: 0, change: 0, connected: false, candles: [], trades: [], socket: null, tradeSocket: null, positions: JSON.parse(localStorage.getItem(paperPositionsKey) || '[]'), orders: JSON.parse(localStorage.getItem(paperOrdersKey) || '[]'), indicators: JSON.parse(localStorage.getItem(indicatorKey) || '[]'), settings: JSON.parse(localStorage.getItem(indicatorSettingsKey) || '{}'), active: ['SMA 20', 'EMA 50'] };
  const indicatorCatalog = [{ name: 'SMA 20', type: 'sma', period: 20, color: '#f3c969' }, { name: 'EMA 50', type: 'ema', period: 50, color: '#69d2ff' }, { name: 'Bollinger Bands', type: 'bollinger', period: 20, color: '#d59cff' }, { name: 'RSI 14', type: 'rsi', period: 14, color: '#ff8b6a' }, { name: 'MACD', type: 'macd', period: 12, color: '#7ee2a8' }, { name: 'Community Trend Pack', type: 'ema', period: 21, color: '#ffb86b', price: '4.99' }];

  const formatPrice = (value) => Number(value).toLocaleString('en-US', { minimumFractionDigits: value < 1 ? 5 : 2, maximumFractionDigits: value < 1 ? 5 : 2 });
  const saveState = () => { localStorage.setItem(paperPositionsKey, JSON.stringify(state.positions)); localStorage.setItem(paperOrdersKey, JSON.stringify(state.orders)); localStorage.setItem(indicatorKey, JSON.stringify(state.indicators)); localStorage.setItem(indicatorSettingsKey, JSON.stringify(state.settings)); window.dispatchEvent(new CustomEvent('makings:paper-storage-updated', { detail: { key: paperOrdersKey } })); };
  const getIndicator = (name) => { const base = [...indicatorCatalog, ...state.indicators].find((indicator) => indicator.name === name); return base ? { ...base, ...state.settings[name] } : null; };
  const endpoint = () => state.mode === 'futures' ? 'https://fapi.binance.com' : 'https://api.binance.com';
  const socketHost = () => state.mode === 'futures' ? 'wss://fstream.binance.com/ws/' : 'wss://stream.binance.com:9443/ws/';

  function average(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
  function sma(values, period) { return values.map((value, index) => index + 1 < period ? null : average(values.slice(index + 1 - period, index + 1))); }
  function ema(values, period) { const result = []; const multiplier = 2 / (period + 1); values.forEach((value, index) => { result[index] = index === 0 ? value : (value - result[index - 1]) * multiplier + result[index - 1]; }); return result; }
  function bollinger(values, period) { return values.map((value, index) => { if (index + 1 < period) return null; const sample = values.slice(index + 1 - period, index + 1); const mean = average(sample); const deviation = Math.sqrt(average(sample.map((item) => (item - mean) ** 2))); return { upper: mean + deviation * 2, lower: mean - deviation * 2 }; }); }
  function rsi(values, period) { return values.map((value, index) => { if (index < period) return null; let gains = 0; let losses = 0; for (let offset = index - period + 1; offset <= index; offset += 1) { const change = values[offset] - values[offset - 1]; if (change >= 0) gains += change; else losses -= change; } const averageGain = gains / period; const averageLoss = losses / period; return averageLoss === 0 ? 100 : 100 - (100 / (1 + averageGain / averageLoss)); }); }
  const asSeriesData = (values, candles) => values.map((value, index) => value === null || value === undefined ? null : ({ time: Math.floor(candles[index].time / 1000), value })).filter(Boolean);

  function drawChart() { if (!state.candles.length) return; const candles = state.candles.slice(-120); const candleData = candles.map((item) => ({ ...item, time: Math.floor(item.time / 1000) })); const closes = candles.map((item) => item.close); candleSeries.setData(candleData); volumeSeries.setData(candles.map((item) => ({ time: Math.floor(item.time / 1000), value: item.volume || 0, color: item.close >= item.open ? 'rgba(49,213,152,.35)' : 'rgba(255,107,122,.35)' }))); overlaySeries.forEach((series) => chart.removeSeries(series)); overlaySeries.clear(); state.active.forEach((name) => { const item = getIndicator(name); if (!item || item.visible === false || item.type === 'rsi') return; const series = chart.addLineSeries({ color: item.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }); const values = item.type === 'sma' ? sma(closes, item.period) : item.type === 'ema' ? ema(closes, item.period) : bollinger(closes, item.period).map((band) => band?.upper); series.setData(asSeriesData(values, candles)); overlaySeries.set(name, series); if (item.type === 'bollinger') { const lower = chart.addLineSeries({ color: item.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }); lower.setData(asSeriesData(bollinger(closes, item.period).map((band) => band?.lower), candles)); overlaySeries.set(`${name}-lower`, lower); } }); const rsiItem = state.active.map(getIndicator).find((item) => item?.type === 'rsi' && item.visible !== false); rsiSeries.setData(rsiItem ? asSeriesData(rsi(closes, rsiItem.period), candles) : []); chart.timeScale().fitContent(); rsiChart.timeScale().fitContent(); }

  function renderIndicators() { const query = (ui.indicatorSearch?.value || '').trim().toLowerCase(); const catalog = [...indicatorCatalog, ...state.indicators].filter((indicator, index, list) => list.findIndex((item) => item.name === indicator.name) === index).filter((indicator) => indicator.name.toLowerCase().includes(query)); ui.activeIndicators.innerHTML = state.active.map((name) => `<button type="button" class="indicator-chip" data-remove-indicator="${name}">${name} x</button>`).join(''); ui.activeIndicators.querySelectorAll('[data-remove-indicator]').forEach((button) => button.addEventListener('click', () => { state.active = state.active.filter((name) => name !== button.dataset.removeIndicator); renderIndicators(); drawChart(); })); ui.library.innerHTML = catalog.length ? catalog.map((indicator) => { const item = getIndicator(indicator.name); const index = [...indicatorCatalog, ...state.indicators].findIndex((entry) => entry.name === indicator.name); const added = state.active.includes(indicator.name); return `<div class="indicator-row" data-indicator-index="${index}"><div class="indicator-row-name"><i style="background:${item.color}"></i><strong>${item.name}</strong>${item.price ? `<small>$${item.price}</small>` : ''}</div><div class="indicator-controls"><label>Period<input class="indicator-period" type="number" min="5" max="200" value="${item.period}" /></label><label>Color<input class="indicator-color" type="color" value="${item.color}" /></label><label class="indicator-visibility"><input class="indicator-visible" type="checkbox" ${item.visible !== false ? 'checked' : ''} />Show</label><button type="button" data-add-indicator="${item.name}">${added ? 'Remove' : item.price && !state.indicators.some((entry) => entry.name === item.name) ? 'Buy' : 'Add'}</button></div></div>`; }).join('') : '<div class="empty-state">No indicators match that name.</div>'; ui.library.querySelectorAll('.indicator-row').forEach((row) => { const index = Number(row.dataset.indicatorIndex); const indicator = [...indicatorCatalog, ...state.indicators][index]; const update = (changes) => { state.settings[indicator.name] = { ...(state.settings[indicator.name] || {}), ...changes }; saveState(); drawChart(); }; row.querySelector('.indicator-period').addEventListener('change', (event) => update({ period: Math.max(5, Math.min(200, Number(event.target.value) || indicator.period)) })); row.querySelector('.indicator-color').addEventListener('input', (event) => update({ color: event.target.value })); row.querySelector('.indicator-visible').addEventListener('change', (event) => update({ visible: event.target.checked })); row.querySelector('[data-add-indicator]').addEventListener('click', () => { if (indicator.price && !state.indicators.some((entry) => entry.name === indicator.name)) state.indicators.push({ ...indicator, purchased: true }); state.active = state.active.includes(indicator.name) ? state.active.filter((name) => name !== indicator.name) : [...state.active, indicator.name]; saveState(); renderIndicators(); drawChart(); }); }); }

  function renderOrders() { ui.orders.innerHTML = state.orders.length ? state.orders.slice(0, 8).map((order) => `<div class="order-row"><span><strong class="${order.side === 'BUY' ? 'trend-up' : 'trend-down'}">${order.side}</strong> ${order.symbol.toUpperCase()} <small>${order.mode}</small></span><span>${order.quantity} @ ${formatPrice(order.price)}</span><time>${new Date(order.time).toLocaleTimeString()}</time></div>`).join('') : '<div class="empty-state">Your paper orders will appear here.</div>'; }
  function renderPositions() { ui.positions.innerHTML = state.positions.length ? state.positions.map((position) => `<div class="position-row"><div><strong>${position.symbol.toUpperCase()}</strong><small>${position.side} ${position.mode} · ${position.quantity}</small></div><div><strong>${formatPrice(state.price)}</strong><small>SL ${position.stopLoss ? formatPrice(position.stopLoss) : '--'} · TP ${position.takeProfit ? formatPrice(position.takeProfit) : '--'}</small></div></div>`).join('') : 'No open paper positions.'; ui.balance.textContent = '10,000.00 USDT'; }

  async function loadCandles() { ui.chartStatus.hidden = false; try { const path = state.mode === 'futures' ? '/fapi/v1/klines' : '/api/v3/klines'; const response = await fetch(`${endpoint()}${path}?symbol=${state.symbol.toUpperCase()}&interval=${state.interval}&limit=120`); if (!response.ok) throw new Error('Binance candles unavailable'); const data = await response.json(); state.candles = data.map((item) => ({ time: item[0], open: Number(item[1]), high: Number(item[2]), low: Number(item[3]), close: Number(item[4]), volume: Number(item[5]) })); ui.chartStatus.hidden = true; drawChart(); } catch (error) { ui.chartStatus.textContent = 'Live chart unavailable. Check your connection.'; } }
  function connectTicker() { if (state.socket) state.socket.close(); state.socket = new WebSocket(`${socketHost()}${state.symbol}@ticker`); state.socket.onopen = () => { ui.status.textContent = `BillionairesXchange ${state.mode} live`; }; state.socket.onmessage = (event) => { const ticker = JSON.parse(event.data); state.price = Number(ticker.c); state.change = Number(ticker.P); ui.price.textContent = `$${formatPrice(state.price)}`; ui.change.textContent = `${state.change >= 0 ? '+' : ''}${state.change.toFixed(2)}%`; ui.change.className = state.change >= 0 ? 'trend-up' : 'trend-down'; ui.orderPrice.placeholder = formatPrice(state.price); ui.estimate.textContent = `$${(state.price * (Number(ui.quantity.value) || 0)).toLocaleString('en-US', { maximumFractionDigits: 2 })}`; renderPositions(); }; state.socket.onerror = () => { ui.status.textContent = 'BillionairesXchange connection unavailable'; }; }
  function connectTradeStream() { if (state.tradeSocket) state.tradeSocket.close(); state.tradeSocket = new WebSocket(`${socketHost()}${state.symbol}@kline_${state.interval}`); state.tradeSocket.onmessage = (event) => { const candle = JSON.parse(event.data).k; if (!candle) return; const nextCandle = { time: Number(candle.t), open: Number(candle.o), high: Number(candle.h), low: Number(candle.l), close: Number(candle.c), volume: Number(candle.v) }; const lastCandle = state.candles[state.candles.length - 1]; if (lastCandle?.time === nextCandle.time) state.candles[state.candles.length - 1] = nextCandle; else state.candles.push(nextCandle); drawChart(); }; }
  function refreshMarket() { loadCandles(); connectTicker(); connectTradeStream(); }

  function setExecutionMode() {
    const live = state.connected;
    ui.orderModeTitle.textContent = live ? 'Live execution' : 'Paper execution';
    ui.orderModePill.textContent = live ? 'LIVE' : 'SIM';
    ui.orderHint.textContent = live ? 'Live orders are sent to Binance. Protective exits are not supported yet.' : 'Protective exits are monitored in this browser for paper trades.';
    ui.orderForm.querySelector('.order-submit').textContent = live ? 'Place live order' : 'Place paper order';
  }

  ui.symbol.addEventListener('change', () => { state.symbol = ui.symbol.value; refreshMarket(); }); ui.timeframe.forEach((button) => button.addEventListener('click', () => { state.interval = button.dataset.timeframe; ui.timeframe.forEach((item) => item.classList.toggle('is-active', item === button)); loadCandles(); })); document.querySelectorAll('[data-trade-mode]').forEach((button) => button.addEventListener('click', () => { state.mode = button.dataset.tradeMode; document.querySelectorAll('[data-trade-mode]').forEach((item) => item.classList.toggle('is-active', item === button)); refreshMarket(); })); document.querySelectorAll('[data-order-side]').forEach((button) => button.addEventListener('click', () => { state.side = button.dataset.orderSide; document.querySelectorAll('[data-order-side]').forEach((item) => item.classList.toggle('is-active', item === button)); })); ui.quantity.addEventListener('input', () => { ui.estimate.textContent = `$${(state.price * (Number(ui.quantity.value) || 0)).toLocaleString('en-US', { maximumFractionDigits: 2 })}`; }); ui.orderType.addEventListener('change', () => { ui.orderPrice.disabled = ui.orderType.value === 'MARKET'; });
  ui.orderForm.addEventListener('submit', async (event) => { event.preventDefault(); const price = ui.orderType.value === 'MARKET' ? state.price : Number(ui.orderPrice.value); const quantity = Number(ui.quantity.value); const stopLoss = Number(ui.stopLoss.value) || 0; const takeProfit = Number(ui.takeProfit.value) || 0; if (!price || !quantity || (stopLoss && takeProfit && ((state.side === 'BUY' && (stopLoss >= price || takeProfit <= price)) || (state.side === 'SELL' && (stopLoss <= price || takeProfit >= price))))) { ui.chartStatus.textContent = 'Check price, quantity, and protective exit levels.'; ui.chartStatus.hidden = false; return; } if (state.connected) { if (stopLoss || takeProfit) { ui.chartStatus.textContent = 'Remove protective exits before placing a live order.'; ui.chartStatus.hidden = false; return; } try { const response = await fetch('/api/binance/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ symbol: state.symbol, side: state.side, mode: state.mode, type: ui.orderType.value, quantity, price }) }); const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Live order failed.'); ui.chartStatus.textContent = `Live order accepted: ${result.order.orderId}`; ui.chartStatus.hidden = false; } catch (error) { ui.chartStatus.textContent = error.message; ui.chartStatus.hidden = false; } return; } const order = { symbol: state.symbol, side: state.side, mode: state.mode, quantity, price, stopLoss, takeProfit, time: Date.now() }; state.orders.unshift(order); state.positions.unshift(order); saveState(); renderOrders(); renderPositions(); ui.chartStatus.textContent = 'Paper order placed with risk controls.'; ui.chartStatus.hidden = false; }); ui.clearOrders.addEventListener('click', () => { state.orders = []; saveState(); renderOrders(); });
  setExecutionMode();
  const openIndicatorWorkspace = () => { ui.indicatorPanel.hidden = false; ui.indicatorSearch.focus(); ui.indicatorPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
  ui.indicatorButton.addEventListener('click', () => { if (ui.indicatorPanel.hidden) openIndicatorWorkspace(); else ui.indicatorPanel.hidden = true; }); ui.marketCreateIndicator.addEventListener('click', openIndicatorWorkspace); ui.closeIndicatorPanel.addEventListener('click', () => { ui.indicatorPanel.hidden = true; }); ui.indicatorSearch.addEventListener('input', renderIndicators);
  ui.builder.addEventListener('click', () => { const name = window.prompt('Indicator name'); const period = Number(window.prompt('Period (5-200)', '20')); if (!name || !period || period < 5 || period > 200) return; state.indicators.push({ name, type: 'sma', period, color: '#ffb86b' }); saveState(); renderIndicators(); });
  document.getElementById('openLibrary').addEventListener('click', () => { const raw = window.prompt('Paste an indicator JSON definition to import'); if (!raw) return; try { const imported = JSON.parse(raw); if (!imported.name || !['sma', 'ema', 'bollinger'].includes(imported.type)) throw new Error('Unsupported indicator'); state.indicators.push({ name: imported.name, type: imported.type, period: Number(imported.period) || 20, color: imported.color || '#ffb86b' }); saveState(); renderIndicators(); } catch (error) { window.alert('Import needs a name plus type: sma, ema, or bollinger.'); } });
  window.addEventListener('resize', drawChart); renderIndicators(); renderOrders(); renderPositions(); refreshMarket();
});

  document.addEventListener('DOMContentLoaded', () => {
    const bankAccountForm = document.getElementById('bankAccountForm');
    const bankOnlineForm = document.getElementById('bankOnlineForm');
    const addBankAccountBtn = document.getElementById('addBankAccountBtn');
    const topAddBankBtn = document.getElementById('topAddBankBtn');
    const paymentMethodsSection = document.getElementById('paymentMethodsSection');
    const paymentStatus = document.getElementById('paymentStatus');

    if (!bankAccountForm || !bankOnlineForm || !addBankAccountBtn) {
      return;
    }

    // Toggle payment methods section when top Add Bank button is clicked
    if (topAddBankBtn && paymentMethodsSection) {
      topAddBankBtn.addEventListener('click', () => {
        paymentMethodsSection.hidden = !paymentMethodsSection.hidden;
        if (!paymentMethodsSection.hidden) {
          paymentMethodsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }

    const paymentForms = [bankAccountForm, bankOnlineForm];
    const showPaymentForm = (form) => {
      paymentForms.forEach((paymentForm) => {
        paymentForm.hidden = paymentForm !== form;
      });
      paymentStatus.textContent = '';
      const firstField = form.querySelector('input, select, textarea, button[type="submit"]');
      if (firstField) firstField.focus();
    };

    const bankRegion = document.getElementById('bankRegion');
    const bankProvider = document.getElementById('bankProvider');
    const bankName = document.getElementById('bankName');
    const onlineBankName = document.getElementById('onlineBankName');
    const bankModeButtons = document.querySelectorAll('[data-bank-mode]');
    const updateBankProvider = () => {
      const region = bankRegion.value;
      bankProvider.querySelectorAll('optgroup').forEach((group) => {
        const visible = group.label.toLowerCase().includes(region === 'usa' ? 'united states' : region === 'uk' ? 'united kingdom' : 'caribbean');
        group.hidden = !visible;
        if (visible && group.querySelector('option')) bankProvider.value = group.querySelector('option').value;
      });
      if (bankName) bankName.value = bankProvider.value;
      if (onlineBankName) onlineBankName.textContent = bankProvider.value;
    };
    bankRegion.addEventListener('change', updateBankProvider);
    bankProvider.addEventListener('change', () => { if (bankName) bankName.value = bankProvider.value; if (onlineBankName) onlineBankName.textContent = bankProvider.value; });
    bankModeButtons.forEach((button) => button.addEventListener('click', () => {
      bankModeButtons.forEach((item) => item.classList.toggle('is-active', item === button));
      showPaymentForm(button.dataset.bankMode === 'online' ? bankOnlineForm : bankAccountForm);
    }));
    updateBankProvider();
    addBankAccountBtn.addEventListener('click', () => showPaymentForm(bankOnlineForm));

    document.querySelectorAll('[data-close-form]').forEach((closeButton) => {
      closeButton.addEventListener('click', () => {
        document.getElementById(closeButton.dataset.closeForm).hidden = true;
      });
    });

    [bankAccountForm, bankOnlineForm].forEach((form) => {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        form.hidden = true;
        form.reset();
        paymentStatus.textContent = form === bankAccountForm
          ? 'Bank account added. It is ready for verification.'
          : `Secure connection started for ${bankProvider.value}. Complete authorization with your bank; BillionairesXchange never receives your password.`;
      });
    });

    const depositBtn = document.getElementById('depositBtn');
    const withdrawBtn = document.getElementById('withdrawBtn');
    const transferBtn = document.getElementById('transferBtn');
    const sendBtn = document.getElementById('sendBtn');
    const transactionMessages = {
      deposit: 'Opening Deposit form...\n\nYou can add funds from:\n- Bank Transfer\n- Credit/Debit Card\n- Crypto Transfer',
      withdraw: 'Opening Withdrawal form...\n\nSelect destination:\n- Bank Account\n- Credit/Debit Card\n- Crypto Wallet',
      transfer: 'Opening Transfer form...\n\nTransfer between:\n- Your Wallets\n- Trading Accounts\n- Vault Storage',
      send: 'Opening Send form...\n\nSend funds to:\n- Contacts\n- Beneficiaries\n- Email Address'
    };

    if (depositBtn) {
      depositBtn.addEventListener('click', () => {
        alert(transactionMessages.deposit);
      });
    }

    if (withdrawBtn) {
      withdrawBtn.addEventListener('click', () => {
        alert(transactionMessages.withdraw);
      });
    }

    if (transferBtn) {
      transferBtn.addEventListener('click', () => {
        alert(transactionMessages.transfer);
      });
    }

    if (sendBtn) {
      sendBtn.addEventListener('click', () => {
        alert(transactionMessages.send);
      });
    }

  });

  // Holdings Management and Currency Conversion
  const initializeHoldings = () => {
    const holdingsTableBody = document.getElementById('holdingsTableBody');
    const preferredCurrencySelect = document.getElementById('preferredCurrency');
    const totalHoldingsValue = document.getElementById('totalHoldingsValue');
    const holdingsChange = document.getElementById('holdingsChange');
    const assetCount = document.getElementById('assetCount');
    const currencyLabel = document.getElementById('currencyLabel');

    if (!holdingsTableBody || !preferredCurrencySelect) {
      return;
    }

    // Sample holdings data
    const userHoldings = [
      { symbol: 'BTC', amount: 0.5, name: 'Bitcoin' },
      { symbol: 'ETH', amount: 5.2, name: 'Ethereum' },
      { symbol: 'SOL', amount: 25.0, name: 'Solana' },
      { symbol: 'DOGE', amount: 500, name: 'Dogecoin' },
      { symbol: 'ADA', amount: 1000, name: 'Cardano' }
    ];

    // Currency symbols and names
    const currencyMap = {
      usd: { symbol: '$', name: 'USD', rate: 1 },
      eur: { symbol: 'â‚¬', name: 'EUR', rate: 0.92 },
      gbp: { symbol: 'Â£', name: 'GBP', rate: 0.79 },
      jmd: { symbol: 'J$', name: 'JMD', rate: 154.5 },
      bbd: { symbol: 'Bds$', name: 'BBD', rate: 2.02 },
      ttd: { symbol: 'TT$', name: 'TTD', rate: 6.75 },
      xcd: { symbol: 'EC$', name: 'XCD', rate: 2.70 }
    };

    let exchangeRates = {};
    let marketData = {};

    // Fetch current crypto prices
    const fetchHoldingsPrices = async () => {
      try {
        const holdingIds = userHoldings.map(h => {
          const idMap = {
            'BTC': 'bitcoin',
            'ETH': 'ethereum',
            'SOL': 'solana',
            'DOGE': 'dogecoin',
            'ADA': 'cardano'
          };
          return idMap[h.symbol];
        }).join(',');

        const response = await fetch(
          `https://api.coingecko.com/api/v3/simple/price?ids=${holdingIds}&vs_currencies=usd&include_24hr_change=true`
        );

        if (response.ok) {
          const data = await response.json();
          marketData = data;
          renderHoldings();
        }
      } catch (error) {
        console.error('Error fetching holdings prices:', error);
        renderHoldings();
      }
    };

    // Get exchange rates for currency conversion
    const fetchExchangeRates = async () => {
      try {
        const response = await fetch(
          'https://api.exchangerate-api.com/v4/latest/USD'
        );

        if (response.ok) {
          const data = await response.json();
          exchangeRates = data.rates;
          fetchHoldingsPrices();
        } else {
          // Fallback to predefined rates if API fails
          exchangeRates = {
            USD: 1,
            EUR: 0.92,
            GBP: 0.79,
            JMD: 154.5,
            BBD: 2.02,
            TTD: 6.75,
            XCD: 2.70
          };
          fetchHoldingsPrices();
        }
      } catch (error) {
        console.error('Error fetching exchange rates:', error);
        // Use fallback rates
        exchangeRates = {
          USD: 1,
          EUR: 0.92,
          GBP: 0.79,
          JMD: 154.5,
          BBD: 2.02,
          TTD: 6.75,
          XCD: 2.70
        };
        fetchHoldingsPrices();
      }
    };

    // Format currency value with symbol and appropriate decimal places
    const formatCurrencyValue = (value, currency) => {
      const currencyInfo = currencyMap[currency];
      const decimals = ['jmd', 'bbd', 'ttd', 'xcd'].includes(currency) ? 2 : 2;
      const formatted = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      }).format(value);
      return `${currencyInfo.symbol}${formatted}`;
    };

    // Render holdings table
    const renderHoldings = () => {
      const selectedCurrency = preferredCurrencySelect.value;
      const currencyInfo = currencyMap[selectedCurrency];
      let totalValue = 0;
      let totalChange = 0;

      holdingsTableBody.innerHTML = '';

      userHoldings.forEach(holding => {
        const idMap = {
          'BTC': 'bitcoin',
          'ETH': 'ethereum',
          'SOL': 'solana',
          'DOGE': 'dogecoin',
          'ADA': 'cardano'
        };

        const coinId = idMap[holding.symbol];
        const priceData = marketData[coinId] || {};
        const priceUSD = priceData.usd || 0;
        const change24h = priceData.usd_24h_change || 0;

        // Convert price to selected currency
        const exchangeRate = exchangeRates[currencyInfo.name] || currencyMap[selectedCurrency].rate;
        const priceInCurrency = priceUSD * exchangeRate;
        const holdingValueUSD = priceUSD * holding.amount;
        const holdingValueInCurrency = holdingValueUSD * exchangeRate;

        totalValue += holdingValueInCurrency;
        totalChange += holdingValueUSD * (change24h / 100);

        const changeClass = change24h >= 0 ? 'positive' : 'negative';
        const changeSign = change24h >= 0 ? '+' : '';

        const row = document.createElement('tr');
        row.innerHTML = `
          <td>
            <div class="asset-name">
              <span class="asset-badge">${holding.symbol.charAt(0).toUpperCase()}</span>
              <div>
                <strong>${holding.symbol}</strong><br>
                <small>${holding.name}</small>
              </div>
            </div>
          </td>
          <td><strong>${holding.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 })}</strong></td>
          <td>${formatCurrencyValue(priceInCurrency, selectedCurrency)}</td>
          <td><strong>${formatCurrencyValue(holdingValueInCurrency, selectedCurrency)}</strong></td>
          <td>
            <span class="price-change ${changeClass}">
              ${changeSign}${change24h.toFixed(2)}%
            </span>
          </td>
        `;
        holdingsTableBody.appendChild(row);
      });

      // Update summary
      const changeClass = totalChange >= 0 ? 'positive' : 'negative';
      const changeSign = totalChange >= 0 ? '+' : '';
      totalHoldingsValue.textContent = formatCurrencyValue(totalValue, selectedCurrency);
      holdingsChange.textContent = `${changeSign}${formatCurrencyValue(totalChange, selectedCurrency)}`;
      holdingsChange.className = `summary-value ${changeClass}`;
      assetCount.textContent = userHoldings.length;
      currencyLabel.textContent = currencyInfo.name;
    };

    // Handle currency selection change
    preferredCurrencySelect.addEventListener('change', () => {
      renderHoldings();
    });

    // Load currency preferences from localStorage
    const savedCurrency = localStorage.getItem('preferredCurrency') || 'usd';
    preferredCurrencySelect.value = savedCurrency;

    // Save currency preference
    preferredCurrencySelect.addEventListener('change', () => {
      localStorage.setItem('preferredCurrency', preferredCurrencySelect.value);
    });

    // Initial load
    fetchExchangeRates();
  };

  // Initialize holdings when page loads
  initializeHoldings();

  document.dispatchEvent(new CustomEvent('makings:trade-footer-ready'));

  const initializeTradeOrderFooter = () => {
    const tableBody = document.getElementById('advancedOrdersTableBody');
    if (!tableBody) return;

    const accountKey = (key) => window.makingsAccountStorageKey?.(key) || key;
    const ordersKey = accountKey('makingsPaperOrders');
    const positionsKey = accountKey('makingsPositionMarketPositions');
    const readArray = (key) => {
      try { const value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value : []; } catch (_) { return []; }
    };
    const orders = readArray(ordersKey);
    const positions = readArray(positionsKey);

    const statusFor = (order) => {
      const status = String(order.status || '').toUpperCase();
      if (status) return status;
      return String(order.type || 'MARKET').toUpperCase() === 'MARKET' ? 'FILLED' : 'OPEN';
    };
    const formatValue = (value) => Number.isFinite(Number(value))
      ? `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: Number(value) < 1 ? 5 : 2, maximumFractionDigits: Number(value) < 1 ? 5 : 2 })}`
      : '$0.00';

    let activeView = 'open';
    const tabs = [...document.querySelectorAll('[data-orders-view]')];

    const render = (view) => {
      activeView = view;
      tabs.forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.ordersView === view)));

      const openOrders = orders.filter((order) => ['OPEN', 'PENDING', 'PARTIALLY_FILLED'].includes(statusFor(order)));
      const count = document.getElementById('advancedOpenOrdersCount');
      if (count) count.textContent = `(${openOrders.length})`;

      let rows = [];
      if (view === 'open') rows = openOrders;
      else if (view === 'history') rows = orders;
      else if (view === 'trades' || view === 'market-trades' || view === 'my-trades') rows = orders.filter((order) => statusFor(order) === 'FILLED');
      else if (view === 'holdings') rows = positions.map((position) => ({ symbol: position.symbol, side: 'HOLDING', type: 'SPOT', quantity: position.quantity, price: position.averagePrice, filled: position.quantity, time: position.time || Date.now(), status: 'OPEN' }));
      else if (view === 'funds') rows = [{ symbol: 'USDT', side: 'AVAILABLE', type: 'BALANCE', quantity: Number(localStorage.getItem(accountKey('makingsPositionMarketBalance')) || 10000), price: 1, filled: Number(localStorage.getItem(accountKey('makingsPositionMarketBalance')) || 10000), time: Date.now(), status: 'AVAILABLE' }];

      tableBody.replaceChildren();
      const empty = document.getElementById('advancedOrdersEmpty');
      const emptyText = document.getElementById('advancedOrdersEmptyText');
      if (!rows.length) {
        if (empty) empty.hidden = false;
        if (emptyText) {
          const labels = { open: 'You have no open orders.', history: 'You have no order history.', trades: 'You have no trade history.', 'market-trades': 'You have no market trades.', 'my-trades': 'You have no trade history.', funds: 'No fund activity.', holdings: 'You have no open holdings.' };
          emptyText.textContent = labels[view] || 'No records found.';
        }
        return;
      }
      if (empty) empty.hidden = true;

      rows.forEach((order) => {
        const row = document.createElement('tr');
        const quantity = Number(order.quantity) || 0;
        const price = Number(order.price) || 0;
        const filled = Number(order.filled ?? (statusFor(order) === 'FILLED' ? quantity : 0));
        const values = [
          new Date(order.time || Date.now()).toLocaleString([], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
          `${String(order.symbol || 'USDT').toUpperCase()}/USDT`,
          String(order.type || 'MARKET').toUpperCase(),
          String(order.side || '--').toUpperCase(),
          formatValue(price),
          quantity.toLocaleString('en-US', { maximumFractionDigits: 8 }),
          '--',
          filled.toLocaleString('en-US', { maximumFractionDigits: 8 }),
          formatValue(quantity * price),
          '--', '--', '--',
          order.stopLoss || order.takeProfit ? `SL ${order.stopLoss ? formatValue(order.stopLoss) : '--'} / TP ${order.takeProfit ? formatValue(order.takeProfit) : '--'}` : '--',
          statusFor(order)
        ];
        values.forEach((value) => { const cell = document.createElement('td'); cell.textContent = value; row.appendChild(cell); });
        tableBody.appendChild(row);
      });

      const cancelAll = document.getElementById('advancedCancelAllOrders');
      if (cancelAll) cancelAll.disabled = openOrders.length === 0;
    };

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => render(tab.dataset.ordersView || 'open'));
    });

    document.getElementById('advancedCancelAllOrders')?.addEventListener('click', () => {
      const remaining = orders.filter((order) => !['OPEN', 'PENDING', 'PARTIALLY_FILLED'].includes(statusFor(order)));
      localStorage.setItem(ordersKey, JSON.stringify(remaining));
      window.dispatchEvent(new CustomEvent('makings:paper-storage-updated', { detail: { key: ordersKey } }));
    });

    document.getElementById('advancedHideOtherPairs')?.addEventListener('change', (event) => {
      tableBody.querySelectorAll('tr').forEach((row) => {
        row.hidden = event.target.checked && !row.children[1]?.textContent.startsWith(`${document.querySelector('#positionsMarketSelect')?.value || ''}/`);
      });
    });

    render(document.querySelector('[data-orders-view][aria-selected="true"]')?.dataset.ordersView || activeView);
  };

  document.addEventListener('DOMContentLoaded', initializeTradeOrderFooter);
  window.addEventListener('storage', initializeTradeOrderFooter);
  window.addEventListener('makings:paper-storage-updated', initializeTradeOrderFooter);
