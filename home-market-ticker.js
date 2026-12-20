const tickerTrack = document.getElementById('homeCoinTickerTrack');
const tickerStatus = document.getElementById('homeCoinTickerStatus');

if (tickerTrack && tickerStatus) {
  const pageSize = 250;
  const coins = [];
  const tickerGroup = document.createElement('div');
  const tickerDuplicateGroup = document.createElement('div');
  let nextApiPage = 1;
  let isLoading = false;
  let hasMoreCoins = true;
  let retryDelay = 5000;
  let retryAfter = 0;

  tickerGroup.className = 'home-coin-ticker-group';
  tickerDuplicateGroup.className = 'home-coin-ticker-group';
  tickerDuplicateGroup.setAttribute('aria-hidden', 'true');
  tickerDuplicateGroup.setAttribute('inert', '');
  tickerTrack.replaceChildren(tickerGroup, tickerDuplicateGroup);

  const formatMarketCap = (value) => value !== null && value !== undefined && value !== ''
    && Number.isFinite(Number(value))
    ? new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      notation: 'compact',
      maximumFractionDigits: 2
    }).format(Number(value))
    : 'Unavailable';

  function createCoinFallback(symbol) {
    const fallback = document.createElement('span');
    fallback.className = 'home-coin-ticker-fallback';
    fallback.textContent = String(symbol || '?').slice(0, 4).toUpperCase();
    fallback.setAttribute('aria-hidden', 'true');
    return fallback;
  }

  function createCoinCard(coin, group) {
    const card = document.createElement('a');
    card.className = 'home-coin-ticker-card';
    card.href = `trade.html?${new URLSearchParams({
      market: String(coin.symbol || '').toUpperCase(),
      ...(coin.id ? { coinId: coin.id } : {})
    })}#trade`;
    card.setAttribute('aria-label', `Trade ${coin.name || 'coin'} (${String(coin.symbol || '').toUpperCase()})`);

    const identity = document.createElement('div');
    identity.className = 'home-coin-ticker-identity';
    if (typeof coin.image === 'string' && /^https:\/\//i.test(coin.image)) {
      const image = document.createElement('img');
      image.src = coin.image;
      image.alt = '';
      image.loading = 'lazy';
      image.addEventListener('error', () => {
        image.replaceWith(createCoinFallback(coin.symbol));
      }, { once: true });
      identity.appendChild(image);
    } else {
      identity.appendChild(createCoinFallback(coin.symbol));
    }

    const labels = document.createElement('span');
    labels.className = 'home-coin-ticker-labels';
    const name = document.createElement('strong');
    name.textContent = coin.name || 'Unknown coin';
    const symbol = document.createElement('small');
    symbol.textContent = String(coin.symbol || '').toUpperCase();
    labels.append(name, symbol);
    identity.appendChild(labels);

    const marketCap = document.createElement('strong');
    marketCap.className = 'home-coin-ticker-market-cap';
    marketCap.textContent = formatMarketCap(coin.market_cap);
    card.append(identity, marketCap);
    group.appendChild(card);
  }

  function updateTickerDuration() {
    const groupWidth = tickerGroup.getBoundingClientRect().width;
    if (groupWidth > 0) {
      tickerTrack.style.setProperty('--home-coin-ticker-duration', `${groupWidth / 110}s`);
    }
  }

  async function loadNextCoinPage() {
    if (isLoading || !hasMoreCoins) return false;
    isLoading = true;
    tickerStatus.textContent = `Loading live market data (page ${nextApiPage})...`;

    try {
      const response = await fetch(
        `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${pageSize}&page=${nextApiPage}&sparkline=false`
      );
      if (!response.ok) throw new Error(`Coin market request failed (${response.status}).`);
      const result = await response.json();
      if (!Array.isArray(result)) throw new Error('Coin market response was invalid.');

      result.forEach((coin) => {
        coins.push(coin);
        createCoinCard(coin, tickerGroup);
        createCoinCard(coin, tickerDuplicateGroup);
      });
      updateTickerDuration();
      nextApiPage += 1;
      hasMoreCoins = result.length === pageSize;
      retryDelay = 5000;
      retryAfter = 0;
      tickerStatus.textContent = `Live market data · ${coins.length.toLocaleString()} coins loaded.`;
      return true;
    } catch (error) {
      console.error('Unable to load homepage coin ticker data:', error);
      retryAfter = Date.now() + retryDelay;
      const currentRetryDelay = retryDelay;
      retryDelay = Math.min(retryDelay * 2, 60000);
      tickerStatus.textContent = coins.length
        ? `Could not load more coins. Showing ${coins.length.toLocaleString()} already loaded.`
        : 'Live coin market data could not be loaded. Please try again later.';
      window.setTimeout(() => {
        if (hasMoreCoins) loadNextCoinPage();
      }, currentRetryDelay);
      return false;
    } finally {
      isLoading = false;
    }
  }

  tickerTrack.addEventListener('animationiteration', () => {
    if (hasMoreCoins && Date.now() >= retryAfter) {
      loadNextCoinPage();
      return;
    }
    if (!hasMoreCoins) {
      tickerStatus.textContent = `All ${coins.length.toLocaleString()} available coins loaded. Auto-scrolling left.`;
    }
  });

  window.addEventListener('resize', updateTickerDuration);
  loadNextCoinPage();
}
