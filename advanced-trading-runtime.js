 (async () => {
  'use strict';
  if (typeof window.makingsAuthInitialized === 'boolean' && !window.makingsAuthInitialized) {
    await new Promise((resolve) => {
      const timeout = window.setTimeout(resolve, 3000);
      document.addEventListener('makings:auth-ready', () => {
        window.clearTimeout(timeout);
        resolve();
      }, { once: true });
    });
  }

  const canvas = document.getElementById('positionsCandleChart');
  const marketList = document.getElementById('advancedMarketList');
  const marketSelect = document.getElementById('positionsMarketSelect');
  const chartPrice = document.getElementById('positionsChartPrice');
  const chartTitle = document.getElementById('positionsChartTitle');
  const marketPrice = document.getElementById('advancedMarketPrice');
  const marketChange = document.getElementById('advancedMarketChange');
  const marketSymbol = document.getElementById('advancedMarketSymbol');
  const orderBookDepth = document.getElementById('advancedOrderBookDepth');
  const orderBookStatus = document.getElementById('advancedOrderBookStatus');

  let candles = [];
  let liveSocket = null;
  const requestedSymbol = new URLSearchParams(window.location.search).get('symbol');
  let activeSymbol = (requestedSymbol || 'BTC').toUpperCase();
  let activeCoinId = 'bitcoin';
  let marketAssets = [];
  const accountStorageKey = (key) => window.makingsAccountStorageKey?.(key) || key;
  const layoutKey = accountStorageKey('makingsAdvancedTradingChartLayout');
  const positionsKey = accountStorageKey('makingsPositionMarketPositions');
  const ordersKey = accountStorageKey('makingsPaperOrders');
  const balanceKey = accountStorageKey('makingsPositionMarketBalance');
  let savedLayout = {};
  try { savedLayout = JSON.parse(localStorage.getItem(layoutKey) || '{}'); } catch (_) {}
  let chartInterval = savedLayout.chartInterval || '1h';
  let chartScale = ['linear', 'logarithmic', 'percentage'].includes(savedLayout.chartScale) ? savedLayout.chartScale : 'linear';
  let chartType = ['candles', 'bars', 'line', 'area'].includes(savedLayout.chartType) ? savedLayout.chartType : 'candles';
  let visibleCandleCount = Math.max(24, Math.min(500, Number(savedLayout.visibleCandleCount) || 180));
  let candleOffset = Math.max(0, Number(savedLayout.candleOffset) || 0);
  let indicatorPanesVisible = savedLayout.indicatorPanesVisible === true;

  const formatPrice = (value) => Number.isFinite(Number(value))
    ? '$' + Number(value).toLocaleString('en-US', { maximumFractionDigits: Number(value) < 1 ? 6 : 2 })
    : '--';

  const compactVolume = (value) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(Number(value) || 0);

  const formatCountdown = (milliseconds) => {
    const totalSeconds = Math.max(0, Math.ceil(Number(milliseconds) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return hours > 0
      ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
      : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };

  async function loadMarkets() {
    marketList.replaceChildren();
    if (!marketList) return;
    try {
      const response = await fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=24h');
      if (!response.ok) throw new Error('CoinGecko unavailable');
      marketAssets = await response.json();
      renderMarkets();
      if (marketAssets.length) {
        const first = marketAssets.find((asset) => asset.symbol.toUpperCase() === activeSymbol) || marketAssets[0];
        selectCrypto(first.symbol.toUpperCase(), first.id);
      }
    } catch (error) {
      marketList.innerHTML = '<p class="advanced-data-empty">Market data unavailable. Check connection.</p>';
    }
  }

  function renderMarkets() {
    if (!marketList) return;
    marketList.replaceChildren();
    marketAssets.slice(0, 100).forEach((asset) => {
      const symbol = String(asset.symbol || '').toUpperCase();
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'advanced-market-option';
      row.dataset.symbol = symbol;
      row.dataset.coinId = asset.id;
      const change = Number(asset.price_change_percentage_24h) || 0;
      row.innerHTML = `<span class="advanced-market-option-symbol">${symbol}</span><span class="advanced-market-option-price">${formatPrice(asset.current_price)}</span><span class="advanced-market-option-change ${change >= 0 ? 'trend-up' : 'trend-down'}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</span>`;
      row.addEventListener('click', () => selectCrypto(symbol, asset.id));
      marketList.appendChild(row);
    });
  }

  function createFallbackCandles() {
    const result = [];
    const now = Date.now();
    let close = 36300;
    for (let index = 179; index >= 0; index -= 1) {
      const open = close;
      close = Math.max(300, close + Math.sin(index / 8) * 180 + ((index * 47) % 260 - 130));
      result.push({
        time: now - index * 3600000,
        open,
        high: Math.max(open, close) + 220,
        low: Math.min(open, close) - 220,
        close,
        volume: 100 + (index * 37) % 900
      });
    }
    return result;
  }

  async function fetchCandles(symbol) {
    chartInterval = chartInterval || '1h';
    if (!canvas) return;
    if (!candles.length) candles = createFallbackCandles();
    drawChart();
    const pair = `${symbol}USDT`;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      const binanceInterval = chartInterval === '1w' ? '1d' : chartInterval;
    const response = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${encodeURIComponent(binanceInterval)}&limit=180`, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Binance candle feed unavailable');
      const rows = await response.json();
      candles = rows.map((row) => ({
        time: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5])
      })).filter((candle) => Number.isFinite(candle.close));
      drawChart();
      connectKlineSocket(symbol);
    } catch (error) {
      if (!candles.length) candles = createFallbackCandles();
      drawChart();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function connectKlineSocket(symbol) {
    if (liveSocket) {
      liveSocket.onclose = null;
      liveSocket.close();
    }
    const pair = `${symbol.toLowerCase()}usdt`;
    const streamInterval = chartInterval === '1w' ? '1d' : chartInterval;
    liveSocket = new WebSocket(`wss://stream.binance.com:9443/ws/${pair}@kline_${streamInterval}`);
    liveSocket.onmessage = (event) => {
      try {
        const kline = JSON.parse(event.data).k;
        if (!kline) return;
        const candle = { time: Number(kline.t), open: Number(kline.o), high: Number(kline.h), low: Number(kline.l), close: Number(kline.c), volume: Number(kline.v) };
        if (candles[candles.length - 1]?.time === candle.time) candles[candles.length - 1] = candle;
        else candles = [...candles, candle].slice(-180);
        drawChart();
      } catch (_) {}
    };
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
      const relativeStrength = averageLoss === 0 ? 100 : averageGain / averageLoss;
      output[index] = 100 - (100 / (1 + relativeStrength));
    }
    return output;
  }

  function calculateEma(values, period) {
    if (!values.length) return [];
    const multiplier = 2 / (period + 1);
    const output = [];
    values.forEach((value, index) => {
      if (index === 0) output.push(value);
      else output.push((value - output[index - 1]) * multiplier + output[index - 1]);
    });
    return output;
  }

  function calculateAtr(candleRows, period = 14) {
    const output = Array(candleRows.length).fill(null);
    for (let index = 1; index < candleRows.length; index += 1) {
      const previousClose = candleRows[index - 1].close;
      const trueRange = Math.max(candleRows[index].high - candleRows[index].low, Math.abs(candleRows[index].high - previousClose), Math.abs(candleRows[index].low - previousClose));
      const start = Math.max(1, index - period + 1);
      const ranges = [];
      for (let rangeIndex = start; rangeIndex <= index; rangeIndex += 1) {
        const previous = candleRows[rangeIndex - 1].close;
        ranges.push(Math.max(candleRows[rangeIndex].high - candleRows[rangeIndex].low, Math.abs(candleRows[rangeIndex].high - previous), Math.abs(candleRows[rangeIndex].low - previous)));
      }
      output[index] = ranges.reduce((sum, range) => sum + range, 0) / ranges.length;
    }
    return output;
  }

  function getCandlestickInterval(milliseconds) {
    const minutes = Math.max(1, Math.round(milliseconds / 60000));
    if (minutes === 1) return '1m';
    if (minutes === 5) return '5m';
    if (minutes === 60) return '1h';
    if (minutes === 240) return '4h';
    if (minutes === 1440) return '1d';
    if (minutes >= 10080) return '1w';
    return '1h';
  }

  function drawIndicatorPanes() {
    const panes = document.getElementById('advancedChartIndicatorPanes');
    if (!panes || panes.hidden || candles.length < 2) return;
    const closes = candles.map((candle) => candle.close);
    const rsi = calculateRsi(closes);
    const ema12 = calculateEma(closes, 12);
    const ema26 = calculateEma(closes, 26);
    const macd = closes.map((_, index) => (ema12[index] || 0) - (ema26[index] || 0));
    const atr = calculateAtr(candles);

    const drawPane = (canvas, label, values, mode) => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(320, rect.width || 520);
      const height = Math.max(70, rect.height || 90);
      const ratio = window.devicePixelRatio || 1;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      const context = canvas.getContext('2d');
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.fillStyle = '#080b10';
      context.fillRect(0, 0, width, height);
      context.fillStyle = '#ffffff';
      context.font = '10px Inter, sans-serif';
      context.fillText(label, 10, 12);
      const valid = values.filter((value) => Number.isFinite(value));
      if (!valid.length) return;
      let min = Math.min(...valid);
      let max = Math.max(...valid);
      if (mode === 'rsi') { min = 0; max = 100; }
      if (mode === 'macd') { const spread = Math.max(Math.abs(min), Math.abs(max), 1); min = -spread; max = spread; }
      if (mode === 'atr') max = Math.max(max, min + 1);
      const span = max - min || 1;
      const xStep = width / Math.max(values.length - 1, 1);
      context.strokeStyle = mode === 'macd' ? '#69d2ff' : mode === 'atr' ? '#f2b90b' : '#ff8b6a';
      context.lineWidth = 1.5;
      context.beginPath();
      let started = false;
      values.forEach((value, index) => {
        if (!Number.isFinite(value)) return;
        const x = index * xStep;
        const y = height - 12 - ((value - min) / span) * (height - 24);
        if (!started) { context.moveTo(x, y); started = true; }
        else context.lineTo(x, y);
      });
      if (started) context.stroke();
      if (mode === 'rsi') {
        context.strokeStyle = 'rgba(255,255,255,.18)';
        context.setLineDash([4, 4]);
        [70, 30].forEach((level) => {
          const y = height - 12 - (level / 100) * (height - 24);
          context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
        });
        context.setLineDash([]);
      }
    };

    drawPane(document.getElementById('positionsRsiPane'), 'RSI 14', rsi, 'rsi');
    drawPane(document.getElementById('positionsMacdPane'), 'MACD', macd, 'macd');
    drawPane(document.getElementById('positionsAtrPane'), 'ATR 14', atr, 'atr');
  }

  function drawChart() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(320, rect.width || 495);
    const height = Math.max(260, rect.height || 260);
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = '#080b10';
    context.fillRect(0, 0, width, height);
    if (!candles.length) {
      context.fillStyle = '#9da7b3';
      context.font = '12px Inter, sans-serif';
      context.fillText(`Loading ${activeSymbol} candles...`, 18, 24);
      return;
    }

    const endIndex = candles.length - candleOffset;
    const startIndex = Math.max(0, endIndex - visibleCandleCount);
    const visibleCandles = candles.slice(startIndex, endIndex);

    const left = 12;
    const right = 72;
    const top = 12;
    const bottom = 30;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    const volumeHeight = Math.min(54, Math.max(34, plotHeight * .16));
    const priceHeight = plotHeight - volumeHeight - 8;
    const lows = visibleCandles.map((candle) => candle.low);
    const highs = visibleCandles.map((candle) => candle.high);
    const rawMin = Math.min(...lows);
    const rawMax = Math.max(...highs);
    const span = rawMax - rawMin || 1;
    const basePrice = visibleCandles[0]?.close || rawMin || 1;
    const min = chartScale === 'logarithmic' ? rawMin : chartScale === 'percentage' ? 100 * (rawMin / basePrice - 1) : rawMin - span * .04;
    const max = chartScale === 'logarithmic' ? rawMax : chartScale === 'percentage' ? 100 * (rawMax / basePrice - 1) : rawMax + span * .04;
    const scaleMin = chartScale === 'logarithmic' ? Math.log(Math.max(min, Number.EPSILON)) : min;
    const scaleMax = chartScale === 'logarithmic' ? Math.log(Math.max(max, Number.EPSILON)) : max;
    const y = (value) => {
      const scaled = chartScale === 'logarithmic'
        ? Math.log(Math.max(value, Number.EPSILON))
        : chartScale === 'percentage'
          ? 100 * (value / basePrice - 1)
          : value;
      return top + ((scaleMax - scaled) / (scaleMax - scaleMin || 1)) * priceHeight;
    };
    const xStep = plotWidth / Math.max(visibleCandles.length - 1, 1);

    context.font = '10px Inter, sans-serif';
    context.textBaseline = 'middle';
    context.strokeStyle = 'rgba(255,255,255,.09)';
    context.fillStyle = '#ffffff';
    for (let index = 0; index < 6; index += 1) {
      const lineY = top + priceHeight * index / 5;
      const ratio = index / 5;
      const scaled = chartScale === 'logarithmic'
        ? Math.exp(scaleMax - ratio * (scaleMax - scaleMin))
        : chartScale === 'percentage'
          ? max - ratio * (max - min)
          : max - ratio * (max - min);
      context.beginPath();
      context.moveTo(left, lineY);
      context.lineTo(width - right, lineY);
      context.stroke();
      context.fillStyle = '#ffffff';
      context.fillText(chartScale === 'percentage' ? `${scaled >= 0 ? '+' : ''}${scaled.toFixed(2)}%` : formatPrice(scaled), width - right + 8, lineY);
    }

    const latest = visibleCandles[visibleCandles.length - 1];
    const latestY = y(latest.close);
    context.save();
    context.setLineDash([4, 4]);
    context.strokeStyle = latest.close >= latest.open ? '#31d598' : '#ff6b7a';
    context.beginPath();
    context.moveTo(left, latestY);
    context.lineTo(width - right, latestY);
    context.stroke();
    context.restore();
    context.fillStyle = latest.close >= latest.open ? '#31d598' : '#ff6b7a';
    context.fillRect(width - right, latestY - 9, right - 8, 18);
    context.fillStyle = '#ffffff';
    context.font = 'bold 10px Inter, sans-serif';
    context.fillText(formatPrice(latest.close), width - right + 5, latestY);

    const highsSorted = [...visibleCandles].sort((a, b) => b.high - a.high);
    const lowsSorted = [...visibleCandles].sort((a, b) => a.low - b.low);
    const resistance = highsSorted[Math.floor(highsSorted.length * .1)]?.high;
    const support = lowsSorted[Math.floor(lowsSorted.length * .1)]?.low;
    if (resistance) {
      const lineY = y(resistance);
      context.save();
      context.setLineDash([6, 5]);
      context.strokeStyle = '#ff6b7a';
      context.beginPath();
      context.moveTo(left, lineY);
      context.lineTo(width - right, lineY);
      context.stroke();
      context.restore();
      context.fillStyle = '#ffffff';
      context.fillText(`Resistance ${formatPrice(resistance)}`, left + 8, lineY - 7);
    }
    if (support) {
      const lineY = y(support);
      context.save();
      context.setLineDash([6, 5]);
      context.strokeStyle = '#31d598';
      context.beginPath();
      context.moveTo(left, lineY);
      context.lineTo(width - right, lineY);
      context.stroke();
      context.restore();
      context.fillStyle = '#ffffff';
      context.fillText(`Support ${formatPrice(support)}`, left + 8, lineY + 11);
    }

    const maxVolume = Math.max(...visibleCandles.map((candle) => candle.volume || 0), 1);
    visibleCandles.forEach((candle, index) => {
      const x = left + index * xStep;
      const rising = candle.close >= candle.open;
      context.strokeStyle = rising ? '#31d598' : '#ff6b7a';
      context.fillStyle = rising ? '#31d598' : '#ff6b7a';
      context.beginPath();
      context.moveTo(x, y(candle.high));
      context.lineTo(x, y(candle.low));
      context.stroke();
      const bodyWidth = chartType === 'bars' ? 1 : Math.max(2, Math.min(8, xStep * .62));
      if (chartType === 'bars') {
        context.beginPath();
        context.moveTo(x - bodyWidth * 2, y(candle.open));
        context.lineTo(x + bodyWidth * 2, y(candle.open));
        context.moveTo(x - bodyWidth * 2, y(candle.close));
        context.lineTo(x + bodyWidth * 2, y(candle.close));
        context.stroke();
      } else {
        const bodyY = y(Math.max(candle.open, candle.close));
        const bodyHeight = Math.max(2, Math.abs(y(candle.open) - y(candle.close)));
        context.fillRect(x - bodyWidth / 2, bodyY, bodyWidth, bodyHeight);
      }
      const volumeBarHeight = ((candle.volume || 0) / maxVolume) * volumeHeight;
      context.globalAlpha = .42;
      context.fillRect(x - bodyWidth / 2, height - bottom - volumeBarHeight, bodyWidth, volumeBarHeight);
      context.globalAlpha = 1;

      if (index === 0 || (index + 1) % Math.max(1, Math.ceil(visibleCandles.length / 6)) === 0) {
        context.fillStyle = '#ffffff';
        context.font = '9px Inter, sans-serif';
        const date = new Date(candle.time);
        const label = chartInterval === '1d' || chartInterval === '1w'
          ? date.toLocaleDateString([], { month: 'short', day: 'numeric' })
          : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        context.fillText(label, x - 18, height - 13);
      }
    });

    try {
      const orders = JSON.parse(localStorage.getItem(ordersKey) || '[]');
      orders.filter((order) => String(order.symbol || activeSymbol).toUpperCase() === activeSymbol && order.time).slice(-30).forEach((order) => {
        const index = visibleCandles.findIndex((candle) => candle.time >= Number(order.time));
        if (index < 0) return;
        const x = left + index * xStep;
        const markerY = y(Number(order.price) || visibleCandles[index].close);
        context.save();
        context.fillStyle = String(order.side).toUpperCase() === 'SELL' ? '#ff6b7a' : '#31d598';
        context.beginPath();
        context.moveTo(x, markerY - 10);
        context.lineTo(x - 6, markerY - 20);
        context.lineTo(x + 6, markerY - 20);
        context.closePath();
        context.fill();
        context.restore();
      });

      const positions = JSON.parse(localStorage.getItem(positionsKey) || '[]');
      positions.filter((position) => String(position.symbol || '').toUpperCase() === activeSymbol).forEach((position) => {
        const entry = Number(position.averagePrice);
        const stopLoss = Number(position.stopLoss);
        const takeProfit = Number(position.takeProfit);
        const quantity = Number(position.quantity) || 0;
        const side = String(position.side || 'BUY').toUpperCase();
        const pnl = (latest.close - entry) * quantity * (side === 'SELL' ? -1 : 1);
        [[entry, '#f2b90b', 'Entry'], [stopLoss, '#ff6b7a', 'SL'], [takeProfit, '#31d598', 'TP']].forEach(([price, color, label]) => {
          if (!(price > 0)) return;
          const lineY = y(price);
          context.save();
          context.setLineDash([7, 5]);
          context.strokeStyle = color;
          context.beginPath();
          context.moveTo(left, lineY);
          context.lineTo(width - right, lineY);
          context.stroke();
          context.restore();
          context.fillStyle = '#ffffff';
          context.fillText(`${label} ${formatPrice(price)}`, left + 8, lineY - 8);
        });
        if (entry > 0) {
          const pnlColor = pnl >= 0 ? 'rgba(49, 213, 152, .86)' : 'rgba(255, 107, 122, .86)';
          context.fillStyle = pnlColor;
          context.fillRect(width - right, y(entry) + 10, right - 8, 18);
          context.fillStyle = '#101010';
          context.font = '600 10px Inter, sans-serif';
          context.fillText(`PnL ${pnl >= 0 ? '+' : ''}${formatPrice(pnl)}`, width - right + 5, y(entry) + 23);
        }
      });
    } catch (_) {}

    drawIndicatorPanes();

    const metaSymbol = document.getElementById('advancedChartSymbol');
    const metaOHLC = document.getElementById('advancedChartOHLC');
    const metaCountdown = document.getElementById('advancedChartCountdown');
    if (metaSymbol) metaSymbol.textContent = `${activeSymbol}USDT · Binance · ${chartInterval.toUpperCase()} · ${chartScale === 'logarithmic' ? 'Log' : chartScale === 'percentage' ? 'Percentage' : 'Linear'}`;
    if (metaOHLC) metaOHLC.textContent = `O ${formatPrice(latest.open)}  H ${formatPrice(latest.high)}  L ${formatPrice(latest.low)}  C ${formatPrice(latest.close)}  V ${compactVolume(latest.volume)}`;
    if (metaCountdown) {
      const intervals = { '1m': 60000, '5m': 300000, '1h': 3600000, '4h': 14400000, '1d': 86400000, '1w': 604800000 };
      const duration = intervals[chartInterval] || 3600000;
      const remaining = duration - (Date.now() - latest.time) % duration;
      metaCountdown.textContent = `Candle closes ${formatCountdown(remaining)}`;
    }
    if (chartPrice) chartPrice.textContent = formatPrice(latest.close);
  }

  async function loadOrderBook(symbol) {
    const pair = `${symbol}USDT`;
    if (!orderBookDepth) return;
    try {
      const response = await fetch(`https://api.binance.com/api/v3/depth?symbol=${pair}&limit=10`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Depth unavailable');
      const depth = await response.json();
      const asks = (depth.asks || []).slice(0, 8).reverse();
      const bids = (depth.bids || []).slice(0, 8);
      orderBookDepth.replaceChildren();
      [...asks, ...bids].forEach(([price, amount], index) => {
        const row = document.createElement('div');
        row.className = `advanced-orderbook-row ${index < asks.length ? 'is-ask' : 'is-bid'}`;
        row.innerHTML = `<span>${formatPrice(price)}</span><span>${Number(amount).toFixed(6)}</span><span>${formatPrice(Number(price) * Number(amount))}</span>`;
        orderBookDepth.appendChild(row);
      });
      if (orderBookStatus) orderBookStatus.textContent = `Live REST · ${symbol}/USDT`;
    } catch (_) {
      if (orderBookStatus) orderBookStatus.textContent = 'Depth unavailable';
    }
  }

  function selectCrypto(symbol, coinId) {
    activeSymbol = String(symbol || 'BTC').toUpperCase();
    activeCoinId = coinId || activeSymbol.toLowerCase();
    if (marketSymbol) marketSymbol.textContent = `${activeSymbol} / USD`;
    if (chartTitle) chartTitle.textContent = `${activeSymbol} / USD`;
    if (marketSelect) marketSelect.value = activeSymbol;
    const asset = marketAssets.find((item) => item.id === activeCoinId);
    if (asset) {
      if (marketPrice) marketPrice.textContent = formatPrice(asset.current_price);
      if (marketChange) {
        const change = Number(asset.price_change_percentage_24h) || 0;
        marketChange.textContent = `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`;
        marketChange.className = change >= 0 ? 'trend-up' : 'trend-down';
      }
    }
    fetchCandles(activeSymbol);
    loadOrderBook(activeSymbol);
  }

  function saveChartLayout() {
    try {
      localStorage.setItem(layoutKey, JSON.stringify({
        chartInterval,
        chartScale,
        chartType,
        visibleCandleCount,
        candleOffset,
        indicatorPanesVisible
      }));
    } catch (_) {}
  }

  canvas?.addEventListener('wheel', (event) => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const plotLeft = 12;
    const plotRight = 72;
    const cursorRatio = Math.max(0, Math.min(1, (event.clientX - rect.left - plotLeft) / Math.max(1, rect.width - plotLeft - plotRight)));
    const previousCount = visibleCandleCount;
    const totalCandles = candles.length || 180;
    const nextCount = Math.max(24, Math.min(totalCandles, Math.round(previousCount * Math.exp(event.deltaY * 0.001))));
    const previousEnd = totalCandles - candleOffset;
    const anchorIndex = previousEnd - previousCount + cursorRatio * (previousCount - 1);
    const nextStart = anchorIndex - cursorRatio * (nextCount - 1);
    visibleCandleCount = nextCount;
    candleOffset = Math.max(0, Math.min(totalCandles - nextCount, Math.round(totalCandles - nextStart - nextCount)));
    saveChartLayout();
    drawChart();
  }, { passive: false });

  document.getElementById('positionsChartExportButton')?.addEventListener('click', () => {
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `${activeSymbol}-advanced-chart.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  });

  document.getElementById('advancedScalePercentage')?.addEventListener('click', () => {
    chartScale = 'percentage';
    document.querySelectorAll('[data-chart-scale]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.chartScale === chartScale)));
    saveChartLayout();
    drawChart();
  });

  document.getElementById('advancedSaveLayout')?.addEventListener('click', () => {
    saveChartLayout();
    if (chartPrice) chartPrice.title = 'Chart layout saved';
  });

  document.getElementById('advancedLoadLayout')?.addEventListener('click', () => {
    try {
      const layout = JSON.parse(localStorage.getItem(layoutKey) || '{}');
      if (layout.chartInterval) chartInterval = layout.chartInterval;
      if (layout.chartScale) chartScale = layout.chartScale;
      if (layout.chartType) chartType = layout.chartType;
      if (Number(layout.visibleCandleCount) >= 24) visibleCandleCount = layout.visibleCandleCount;
      if (Number.isFinite(Number(layout.candleOffset))) candleOffset = layout.candleOffset;
      indicatorPanesVisible = layout.indicatorPanesVisible === true;
      const panes = document.getElementById('advancedChartIndicatorPanes');
      if (panes) panes.hidden = !indicatorPanesVisible;
      document.getElementById('advancedIndicatorToggle')?.setAttribute('aria-pressed', String(indicatorPanesVisible));
      document.querySelectorAll('[data-chart-scale]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.chartScale === chartScale)));
      drawChart();
    } catch (_) {}
  });

  document.getElementById('advancedIndicatorToggle')?.addEventListener('click', (event) => {
    const panes = document.getElementById('advancedChartIndicatorPanes');
    if (!panes) return;
    indicatorPanesVisible = panes.hidden;
    panes.hidden = !indicatorPanesVisible;
    event.currentTarget.setAttribute('aria-pressed', String(indicatorPanesVisible));
    saveChartLayout();
    window.requestAnimationFrame(drawChart);
  });

  const quickTicket = document.getElementById('chartTradeTicket');
  const quickTicketHandle = quickTicket?.querySelector('[data-ticket-drag-handle]');
  const chartWrap = document.querySelector('.positions-chart-wrap');
  if (quickTicket && quickTicketHandle && chartWrap) {
    quickTicket.classList.add('is-docked');
    try {
      const saved = JSON.parse(localStorage.getItem('advancedQuickTradePosition') || '{}');
      if (Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        quickTicket.style.left = `${saved.left}px`;
        quickTicket.style.top = `${saved.top}px`;
      }
    } catch (_) {}

    quickTicketHandle.addEventListener('pointerdown', (event) => {
      if (event.target.closest('[data-ticket-close]')) return;
      event.preventDefault();
      quickTicketHandle.setPointerCapture(event.pointerId);
      const wrapRect = chartWrap.getBoundingClientRect();
      const ticketRect = quickTicket.getBoundingClientRect();
      const offsetX = event.clientX - ticketRect.left;
      const offsetY = event.clientY - ticketRect.top;

      const move = (moveEvent) => {
        const left = Math.max(0, Math.min(wrapRect.width - ticketRect.width, moveEvent.clientX - wrapRect.left - offsetX));
        const top = Math.max(0, Math.min(wrapRect.height - ticketRect.height, moveEvent.clientY - wrapRect.top - offsetY));
        quickTicket.style.left = `${left}px`;
        quickTicket.style.top = `${top}px`;
      };
      const stop = () => {
        quickTicketHandle.removeEventListener('pointermove', move);
        quickTicketHandle.removeEventListener('pointerup', stop);
        quickTicketHandle.removeEventListener('pointercancel', stop);
        try {
          localStorage.setItem('advancedQuickTradePosition', JSON.stringify({
            left: parseFloat(quickTicket.style.left) || 8,
            top: parseFloat(quickTicket.style.top) || 8
          }));
        } catch (_) {}
      };
      quickTicketHandle.addEventListener('pointermove', move);
      quickTicketHandle.addEventListener('pointerup', stop);
      quickTicketHandle.addEventListener('pointercancel', stop);
    });
  }

  window.addEventListener('resize', () => window.requestAnimationFrame(drawChart));

  const paperPositionsKey = positionsKey;
  const paperOrdersKey = ordersKey;
  const paperBalanceKey = balanceKey;

  function readStoredArray(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(value) ? value : [];
    } catch (_) {
      return [];
    }
  }

  function getCurrentTradePrice() {
    const headerPrice = Number(String(marketPrice?.textContent || '').replace(/[^0-9.]/g, ''));
    if (headerPrice > 0) return headerPrice;
    const latest = candles[candles.length - 1];
    return latest ? Number(latest.close) : 0;
  }

  function placeStandalonePaperTrade(side, coinAmount, priceOverride = 0) {
    const price = Number(priceOverride) > 0 ? Number(priceOverride) : getCurrentTradePrice();
    const quantity = Number(coinAmount);
    if (!(price > 0) || !(quantity > 0)) {
      if (orderBookStatus) orderBookStatus.textContent = 'Enter amount and wait for price';
      return false;
    }

    let positions = readStoredArray(paperPositionsKey);
    let orders = readStoredArray(paperOrdersKey);
    let balance = Number(localStorage.getItem(paperBalanceKey));
    if (!Number.isFinite(balance) || balance < 0 || (balance === 0 && positions.length === 0 && orders.length === 0)) balance = 10000;

    const positionIndex = positions.findIndex((position) => String(position.symbol).toUpperCase() === activeSymbol);
    const position = positions[positionIndex];
    const total = price * quantity;

    if (side === 'BUY') {
      if (total > balance) return false;
      balance -= total;
      if (position) {
        const nextQuantity = Number(position.quantity) + quantity;
        position.averagePrice = ((Number(position.averagePrice) * Number(position.quantity)) + total) / nextQuantity;
        position.quantity = nextQuantity;
        position.side = 'BUY';
      } else {
        positions.push({ symbol: activeSymbol, side: 'BUY', quantity, averagePrice: price });
      }
    } else {
      if (!position || Number(position.quantity) < quantity) return false;
      balance += total;
      position.quantity = Number(position.quantity) - quantity;
      if (position.quantity < 0.00000001) positions.splice(positionIndex, 1);
    }

    orders.unshift({ id: `order-${Date.now()}`, symbol: activeSymbol, side, mode: 'spot', type: 'PAPER', orderType: 'MARKET', quantity, price, status: 'FILLED', time: Date.now() });
    localStorage.setItem(paperPositionsKey, JSON.stringify(positions));
    localStorage.setItem(paperOrdersKey, JSON.stringify(orders));
    localStorage.setItem(paperBalanceKey, String(balance));
    if (chartPrice) chartPrice.textContent = formatPrice(price);
    if (orderBookStatus) orderBookStatus.textContent = `${side} ${quantity} ${activeSymbol} · FILLED`;
    return true;
  }

  document.querySelectorAll('[data-trade-order-side]').forEach((panel) => {
    const side = panel.dataset.tradeOrderSide;
    const amountInput = panel.querySelector('[data-order-amount]');
    const priceInput = panel.querySelector('[data-order-price]');
    const submitButton = panel.querySelector('.trade-order-submit');
    const sync = () => {
      if (submitButton) submitButton.disabled = !(Number(amountInput?.value) > 0);
      if (priceInput && !(Number(priceInput.value) > 0)) {
        priceInput.value = String(getCurrentTradePrice() || '');
      }
    };
    amountInput?.addEventListener('input', sync);
    submitButton?.addEventListener('click', () => {
      const quantity = Number(amountInput?.value) || 0;
      const price = Number(priceInput?.value) || getCurrentTradePrice();
      placeStandalonePaperTrade(side, quantity, price);
      if (submitButton && Number(amountInput?.value) > 0) amountInput.value = '';
    });
    sync();
  });

  quickTicket?.querySelectorAll('[data-ticket-submit]').forEach((button) => {
    button.addEventListener('click', () => {
      const usdtAmount = Number(quickTicket.querySelector('[data-ticket-amount]')?.value) || 0;
      const price = getCurrentTradePrice();
      const quantity = usdtAmount > 0 && price > 0 ? usdtAmount / price : 0;
      if (placeStandalonePaperTrade(button.dataset.ticketSubmit, quantity, price)) {
        const quickAmount = quickTicket.querySelector('[data-ticket-amount]');
        if (quickAmount) quickAmount.value = '';
      }
    });
  });

  document.querySelectorAll('[data-chart-interval]').forEach((button) => {
    button.addEventListener('click', () => {
      chartInterval = button.dataset.chartInterval || '1h';
      document.querySelectorAll('[data-chart-interval]').forEach((item) => item.classList.toggle('is-active', item === button));
      const intervalLabel = document.querySelector('.positions-chart-interval-label');
      if (intervalLabel) intervalLabel.textContent = chartInterval.toUpperCase();
      fetchCandles(activeSymbol);
    });
  });

  document.getElementById('advancedChartTypeToggle')?.addEventListener('click', (event) => {
    chartType = chartType === 'candles' ? 'bars' : 'candles';
    event.currentTarget.dataset.chartType = chartType;
    event.currentTarget.textContent = chartType === 'candles' ? 'Candles' : 'Bars';
    event.currentTarget.setAttribute('aria-pressed', String(chartType === 'candles'));
    drawChart();
  });

  document.getElementById('advancedScaleToggle')?.addEventListener('click', (event) => {
    chartScale = chartScale === 'linear' ? 'logarithmic' : 'linear';
    event.currentTarget.dataset.chartScale = chartScale;
    event.currentTarget.textContent = chartScale === 'linear' ? 'Linear' : 'Log';
    document.querySelectorAll('[data-chart-scale]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.chartScale === chartScale)));
    drawChart();
  });
  if (!candles.length) candles = createFallbackCandles();
  drawChart();
  if (marketSelect) marketSelect.value = activeSymbol;
  if (chartTitle) chartTitle.textContent = `${activeSymbol} / USD`;
  if (marketSymbol) marketSymbol.textContent = `${activeSymbol} / USD`;
  fetchCandles(activeSymbol);
  loadOrderBook(activeSymbol);
  window.requestAnimationFrame(() => {
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(320, rect.width || 518);
      canvas.height = Math.max(260, rect.height || 265);
      drawChart();
    }
  });
  window.setInterval(() => window.requestAnimationFrame(drawChart), 1000);
})();
