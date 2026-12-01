# Residential IoT Monitoring — surveys

Deploy the contents of this archive to the root of the new repository, then enable GitHub Pages from main / (root).

Window: `index.html?event=<event UUID>&token=<occupant token>`
Daily: `daily.html?event=<event UUID>&token=<daily event token>` (owner occupant token also supported by the generic RPC).

Do not publish real participant tokens, credentials or Firebase service account keys. The configured Supabase publishable key is public. Accounts are provisioned by the administrator; the old invitation callback is intentionally omitted.

Daily V8 Q12: sleepiness = 1 (اصلاً), 2 (کم), 3 (زیاد). Old raw data must remain unchanged; for harmonized analysis only, old 3 and 4 map to 3.

Static checks only; live RPC, browser, offline, concurrency and Android integration still require testing. Local storage contains queued responses and tokens; do not use shared browser profiles.
