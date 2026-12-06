# GroupShare Pro (CiriaQ Technologies)

Chrome extension (Manifest V3, vanilla JS, no build step) that organizes sharing one existing Facebook post to many groups.

## Install (developer mode)
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Pin GroupShare Pro, click it, then click **Open workspace**.

## Multi-Share on Facebook
- **Import your groups once:** open https://www.facebook.com/groups/joins/, scroll to the bottom so Facebook loads all of them, then click **Import** on the GroupShare bar (bottom-left).
- **Share a post:** every post gets a blue **Multi-Share** button next to Share. It opens a picker with search, Select all, presets and an optional message. **Share to N groups** puts them in the GroupShare queue; then use **Open GroupShare panel** to go through them.
- If the post's link can't be read (Facebook often hides it until you hover the time), paste it from the post's ··· menu → Copy link.

## How sharing works
Facebook has no official API for posting into arbitrary groups, and scripted clicking in its UI risks the account. So every share is **user-assisted**:

1. The extension opens Facebook's official share dialog (`sharer.php`) and copies your message.
2. You choose **Share to a group** → the group, paste, and post.
3. You record the result: *Submitted*, *Needs admin approval*, *Failed* or *Skip*.

The extension never clicks, types or posts on Facebook, and it never reads cookies, tokens or passwords. If a Facebook tab hits a checkpoint/CAPTCHA page, all running sessions pause automatically (the service worker watches tab URLs).

## Layout
| Path | What |
|---|---|
| `manifest.json` | Permissions: storage, sidePanel, scripting, notifications; host access to facebook.com only |
| `background/service-worker.js` | Toolbar badge, checkpoint auto-pause, history pruning, and the validated message API used by Multi-Share. Stateless (MV3 workers get suspended) |
| `content/multishare.js` | On facebook.com: Multi-Share button + group picker, and the group import bar on /groups/joins/ |
| `lib/store.js` | Data model + queue/duplicate/history logic (pure, tested) |
| `lib/facebook.js` | Post/group URL validation, share-dialog URL, page reader |
| `sidepanel/` | Main workspace: Home, Share (Post → Groups → Review → Progress), Groups, Presets, History, Settings |
| `popup/` | Quick status + open workspace |
| `ui/base.css` | Design tokens and components: see `DESIGN.md` |
| `scripts/make-icons.mjs` | Regenerates `assets/icons/*.png` |

## Test
```
node --test test/
```
Covers URL parsing, duplicate protection, task/session transitions, pause/cancel, history pruning and CSV export.
