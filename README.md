# Hash Hedge Position Helper

Chrome extension that adds a position calculator to [Hash Hedge](https://hashhedge.com) crypto prop trading platform.

![Screenshot](screenshots/screenshot.png)

## Features

- **Position Calculator** — Calculate position size, quantity, and risk based on your margin
- **Auto Leverage Sync** — Automatically reads leverage from the trading form (1x-5x)
- **Risk/Reward Ratio** — Shows clean R:R matching TradingView chart
- **Commission Tracking** — Calculates exact fees (0.03% taker) for entry and exit
- **Stop Loss & Take Profit** — Shows actual USD amounts including commission
- **One-Click Sync** — Transfer calculated values to order form instantly

## Installation

### From Chrome Web Store
*(Link coming soon after review)*

### Manual Installation (Developer Mode)
1. Download or clone this repository
2. Open `chrome://extensions/` in Chrome
3. Enable **Developer mode** (toggle in top right)
4. Click **Load unpacked**
5. Select the extension folder

## Usage

1. Open Hash Hedge trading page
2. Double-click on a position on the TradingView chart to open Long/Short Position dialog
3. The Position Calculator widget appears to the left of the dialog
4. Enter your desired margin in USDT
5. View calculated: position size, quantity, stop loss, take profit, commission, and R:R
6. Click **"Sync to Order Form"** to transfer values to the order form

## How It Works

The extension:
1. Detects when you open a Long/Short Position dialog on TradingView chart
2. Reads entry price, stop loss, and take profit from the dialog
3. Reads current leverage from Hash Hedge order form
4. Calculates position metrics based on your margin input
5. Can sync values back to the order form via postMessage API

## Technical Details

- Works with TradingView embedded charts on Hash Hedge
- Supports both Long and Short positions
- Handles cross-iframe communication (main page → TradingView iframe → blob iframe)
- Commission: 0.03% taker fee (entry + exit)

## Privacy

This extension:
- ✅ Does NOT collect any personal data
- ✅ Does NOT send data to external servers
- ✅ Works entirely locally in your browser
- ✅ Only activates on hashhedge.com domains
- ✅ Open source — review the code yourself

## Files

```
├── manifest.json      # Extension configuration
├── content.js         # Main logic (calculator, sync, iframe communication)
├── styles.css         # Widget styling
├── icon16.png         # Toolbar icon
├── icon48.png         # Extension icon
├── icon128.png        # Store icon
└── privacy-policy.html # Privacy policy
```

## Contributing

Issues and pull requests are welcome!

## License

MIT License — feel free to use and modify.

## Disclaimer

This extension is not affiliated with Hash Hedge. Use at your own risk. Always verify calculations before trading.
