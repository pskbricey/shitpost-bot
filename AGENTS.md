# Awards terminology

A shitpost is a root post in #shitpost or a thread reply also sent to the
main channel. Count each message once. Replies posted only inside a thread
are excluded from shitpost counts.
Awards use this pool by default. Rules that explicitly score thread replies
can use the thread reply pool.

# Live preview

After making any changes in this repository, verify that the awards HTML server is still serving the updated page at `http://127.0.0.1:8765/`. Use an HTTP request to check that the page loads. If the server has stopped, start it again with the command below, verify that the page loads, and leave the server running so the user can view updates live.

```sh
python3 -m http.server 8765 --bind 127.0.0.1 \
  --directory archives/merged-2026-11-30/awards-site
```
