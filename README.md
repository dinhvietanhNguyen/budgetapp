# Budget (PWA)

A budget app you install on your iPhone from Safari. It tracks income, expenses, savings, category budgets and savings goals.
All amounts are in Canadian dollars (CAD). Each transaction can record **who made it**.

## People ("Made by")

- Add the people who share the budget in **Settings → People**, or pick **➕ Add person…** in the "Made by" list of a transaction.
- On each phone, set **"This device belongs to"** so new transactions are filled in with that person automatically.
- To share one budget, everyone signs in to the **same sync account** on their own phone.
  The "Made by" field is what tells you who entered or paid each transaction.
- Home shows spending per person for the month. Tap a person to see only their transactions.
Data is saved on the device first, so it works offline. When you sign in, it syncs to Supabase.

## Files

| File | What it does |
|---|---|
| `index.html`, `styles.css` | App shell and look (light/dark, iPhone safe areas) |
| `js/app.js` | Screens: Home, History, Budget, Savings, Settings |
| `js/store.js` | Local storage of all records (works offline) |
| `js/sync.js` | Sync with Supabase (push local changes, pull remote, last edit wins) |
| `js/config.js` | Your Supabase URL + anon key (optional — can also be entered in Settings) |
| `supabase/schema.sql` | Database table + security rules to run once in Supabase |
| `sw.js`, `manifest.webmanifest`, `icons/` | Make it installable and offline-capable |

## Run locally

```powershell
python -m http.server 5173
```
Then open http://localhost:5173.

## Turn on sync (one time, ~5 minutes)

1. Create a free project at https://supabase.com.
2. In the dashboard open **SQL Editor**, paste all of `supabase/schema.sql` and click **Run**.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key.
4. Paste them into `js/config.js` (recommended: then every device has them automatically),
   or enter them in the app under **Settings → Sync account**.
5. In the app: **Settings → Create account**, then sign in with the same email/password on your other devices.
   - Supabase asks new accounts to confirm their email by default. To skip that for a personal app:
     **Authentication → Sign In / Providers → Email → turn off "Confirm email"**.

The anon key is safe to put in the page: Row Level Security in `schema.sql` means each user can only read and write their own rows.

## Put it on your iPhone

iPhones only install PWAs from an **https** address, so host the folder somewhere. Any of these are free:

- **Netlify Drop**: go to https://app.netlify.com/drop and drag this folder onto the page.
- **GitHub Pages**: push the folder to a repo, then turn on **Settings → Pages**.
- **Vercel / Cloudflare Pages**: import the repo; it needs no build step.

Then on the iPhone, open the URL in **Safari** → **Share** → **Add to Home Screen**.

## Updating the app

After changing files, bump `VERSION` in `sw.js` (e.g. `v1` → `v2`) and redeploy.
Installed copies load the new version the next time they're opened, and use it from the launch after that.

## How the money is counted

- **Total balance** = all income − all expenses (includes savings)
- **Savings** = money moved to savings − money withdrawn from savings
- **Available** = total balance − savings
- **Left in budget** (per month) = sum of category limits − spent this month
  (if no limits are set: income − spent − saved this month)
