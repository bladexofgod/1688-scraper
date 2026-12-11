# Login — 1688 (one page, for Zero)

1688-cli has **no API key**. It logs in with your normal 1688 buyer
account, by QR scan — the same as logging into 1688 in a fresh browser.

## Before you start

1. Install the **1688 app** on your phone (Alibaba 1688 — 1688.com app).
   Log into it with your 1688 / Taobao / Alipay account. If you do not
   have a 1688 account yet, create one in the app first.
2. This login is done on the computer running the scraper (this VM).
   The QR code appears in the terminal — you scan it with the 1688 app.

## Steps

```bash
1688 login
```

1. A QR code appears in the terminal. You have **300 seconds** (5 minutes)
   to scan it. Need longer? `1688 login --timeout 600`
2. Open the 1688 app → scan the QR → confirm the login on your phone.
3. The CLI auto-starts its background daemon after login.
4. Check it worked:
   ```bash
   1688 whoami     # should show your account nick + memberId
   1688 doctor     # session should no longer say "not logged in"
   ```

## If a slider / verification appears (滑块)

1688 sometimes shows a slider check on a new session. There is no
automatic way past it — solve it once by hand:

```bash
1688 login --headed
# a real browser window opens — drag the slider yourself
```

After that the verified session is reused by later commands. The same
`--headed` flag works on any command, e.g. `1688 search 牛仔夹克 --headed`.

## Re-login

- One login **lasts weeks**. Re-scan only when 1688 invalidates it
  (a command will fail, or `1688 doctor` will say "not logged in").
- Force a fresh login any time: `1688 login --force`
- Log out / clear the session: `1688 logout`
- Session files live in `~/.1688/profiles/default/` — do not delete
  them unless you want to log in again from scratch.

## First test after login (do this before any big run)

```bash
cd ~/workspace/1688-scraper
./search.sh "牛仔夹克" --max 5 --sort best-selling
```

It should print an `output/search-*.json` path with real offers in it.
If it instead prints `NETWORK_ERROR` / `ERR_TUNNEL_CONNECTION_FAILED`
(the same error the no-login probe hit on 2026-12-10), the problem is
the network on this VM, not your login — 1688.com is not reachable
from here, and the scraper needs to run from a computer/network that
can open 1688.com directly. Tell Muse the exact error and do not
keep retrying — repeated retries trigger risk control.

## What login does NOT do

- It does not place orders, add to cart, or message sellers.
  Those are separate commands and are not in the wrapper scripts.
- It does not give "full catalog" access in one go (see README §7) —
  catalog is built keyword by keyword, at human pace.
