# Global Admin Command Center Setup Guide (`/admin`)

Sign in from any phone or computer worldwide at **`https://dwaynejohnsonofficial.com/admin`** with 7-day `HttpOnly` signed sessions, real-time signup geolocation, compulsory Phone Number enforcement, and live Hostinger IMAP mail sync.

---

## Step 1: Provision a Cloud PostgreSQL Database (Supabase / Neon / Vercel Postgres)

1. Create a free PostgreSQL database on **[Supabase](https://supabase.com)**, **[Neon](https://neon.tech)**, or **Vercel Storage → Postgres**.
2. Copy the **Connection String (URI)** (`DATABASE_URL`).
3. *(Automatic + Backup)* `api/_lib/db.js` automatically runs `CREATE TABLE IF NOT EXISTS` on first boot. You can also run `database/schema.sql` directly in your provider's SQL Editor (or `psql "$DATABASE_URL" -f database/schema.sql`) to initialize all 5 tables (`members`, `messages`, `site_events`, `email_logs`, `site_settings`) immediately.

---

## Step 2: Generate Your Admin Password Hash & Session Secret

Run locally inside `site/`:

```bash
node scripts/hash-password.mjs "YourSuperStrongPassword123!"
```

Copy the generated `ADMIN_PASSWORD_HASH` and `ADMIN_SESSION_SECRET`.

---

## Step 3: Set Environment Variables in Vercel (Production)

Go to **Vercel Dashboard → `the-rock-official` → Settings → Environment Variables**:

| Variable | Value / Example | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | `postgresql://...` | Cloud PostgreSQL persistence (Supabase / Neon / Vercel Postgres) |
| `ADMIN_EMAIL` | `admin@dwaynejohnsonofficial.com` | Global Admin sign-in email (no IP lock) |
| `ADMIN_PASSWORD_HASH` | `scrypt$16384$8$1$...` | Output from `scripts/hash-password.mjs` |
| `ADMIN_SESSION_SECRET` | `<64-char hex>` | Signs 7-day `HttpOnly`, `Secure`, `SameSite=Lax` cookies |
| `IMAP_HOST` | `imap.hostinger.com` | Hostinger IMAP server for live incoming mail inside `/admin` |
| `IMAP_PORT` | `993` | Hostinger IMAP SSL/TLS port |
| `IMAP_USER` | `contact@dwaynejohnsonofficial.com` | Hostinger mailbox address |
| `IMAP_PASS` | `<mailbox password>` | Hostinger mailbox password |
| `RESEND_API_KEY` | `re_...` | Already configured — automated Fan Club welcome & alert emails |
| `FANCLUB_INBOX` | `contact@dwaynejohnsonofficial.com` | Already configured — receives Fan Club & letter alerts |
| `RESEND_FROM_EMAIL` | `fanclub@dwaynejohnsonofficial.com` | Already configured — verified sender domain |
| `SITE_URL` | `https://dwaynejohnsonofficial.com` | Already configured — canonical domain |

After saving new environment variables in Vercel, trigger a quick **Redeploy** so the serverless functions pick them up.
