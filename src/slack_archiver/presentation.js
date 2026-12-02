import { emojiText } from "./emoji.js";

"use strict";

const stage = document.getElementById("stage");
const slideContent = document.getElementById("slide");
let data;
try {
  const response = await fetch("./awards.json");
  if (!response.ok) throw new Error("Awards data unavailable");
  data = await response.json();
} catch (error) {
  stage.textContent = "Could not load the awards. Open the site through its web server.";
  document.getElementById("controls").hidden = true;
  throw error;
}
const { brothers, assets, period, captured, summary, timezone } = data;
for (const row of brothers) {
  row.elo = 1000 + 100 * (row.omegaluls - 2 * row.charlies) / (row.messages + 15);
}
const awards = data.awards.flatMap(award => award.nominations
  ? [{ ...award, nominationSlide: true }, award] : [award]);
let statsTab = "leaderboards";
let leaderboardMetric = "elo";
const announcement = document.getElementById("announcement");
const controls = document.getElementById("controls");
const mode = document.getElementById("mode");
const jump = document.getElementById("jump");
const sound = document.getElementById("sound");
const progress = document.getElementById("progress");
const back = document.getElementById("back");
const next = document.getElementById("next");
const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const roster = [...brothers].sort((a, b) => name(a).localeCompare(name(b)));
let slide = 0;
let revealed = 0;
let exploring = false;
let person = brothers[0]?.user || "";
let comparison = "";
let showPcShare = false;
let audio;
let volume;
let beat;
let soundOn = false;
let step = 0;

function tone(note, when, duration, level, wave = "sine") {
  const oscillator = audio.createOscillator();
  const envelope = audio.createGain();
  oscillator.type = wave;
  oscillator.frequency.value = 440 * 2 ** ((note - 69) / 12);
  envelope.gain.setValueAtTime(0, when);
  envelope.gain.linearRampToValueAtTime(level, when + 0.025);
  envelope.gain.exponentialRampToValueAtTime(0.001, when + duration);
  oscillator.connect(envelope).connect(volume);
  oscillator.start(when);
  oscillator.stop(when + duration + 0.02);
}

function tick() {
  const chords = [[45, 60, 64, 67], [41, 57, 60, 64], [48, 59, 62, 67], [43, 59, 62, 65]];
  const chord = chords[Math.floor(step / 8)];
  const when = audio.currentTime + 0.025;
  if (step % 4 === 0) tone(chord[0], when, 0.45, 0.15, "triangle");
  tone(chord[[1, 2, 3, 2, 1, 3, 2, 3][step % 8]], when, 0.21, 0.064);
  step = (step + 1) % 32;
}

function syncSound() {
  clearInterval(beat);
  if (!audio) return;
  const active = soundOn && !exploring && !document.hidden;
  volume.gain.setTargetAtTime(active ? 0.5 : 0, audio.currentTime, 0.03);
  if (active) {
    tick();
    beat = setInterval(tick, 246);
  }
}

function fanfare(rank) {
  if (!soundOn || document.hidden) return;
  const notes = rank === 1 ? [72, 76, 79, 84] : [64, 67, 72];
  notes.forEach((note, index) => tone(note, audio.currentTime + 0.03 + index * 0.075, 0.43, 0.24, "triangle"));
}

sound.addEventListener("click", async () => {
  soundOn = !soundOn;
  if (soundOn) {
    try {
      if (!audio) {
        audio = new AudioContext();
        volume = audio.createGain();
        volume.gain.value = 0;
        volume.connect(audio.destination);
      }
      await audio.resume();
    } catch {
      soundOn = false;
    }
  }
  sound.setAttribute("aria-pressed", soundOn);
  sound.textContent = soundOn ? "Sound on" : "Sound off";
  syncSound();
});
document.addEventListener("visibilitychange", syncSound);

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function svgNode(tag, attributes = {}) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function name(row) {
  return row.name || row.user || "Unknown";
}

function score(value, metric) {
  if (value == null) return "—";
  if (value === "Infinity") return "∞";
  if (metric === "elo") return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value);
  return ["hit_rate", "approval_share"].includes(metric)
    ? percent.format(value) : numbers.format(value);
}

function picture(key, alt, className) {
  const img = node("img", className);
  img.alt = alt;
  img.src = assets[key].url;
  return img;
}

function avatar(row) {
  const initials = name(row).trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
  return row.avatar ? picture(row.avatar, "", "avatar") : node("span", "avatar", initials);
}

const people = new Map([...Object.entries(data.mention_names || {}), ...roster.map(row => [row.user, name(row)])]);
const timestamp = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone });
const captureDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: timezone });

function emoji(id, key = `emoji/${id}`) {
  if (assets[key]) return picture(key, id);
  const element = node("span", "", emojiText(id));
  element.title = id;
  return element;
}

function slackLink(url, label) {
  const link = node("a", "", label);
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function captionNodes(text) {
  const tokens = /<(https?:\/\/[^<>|]+)(?:\|([^<>]+))?>|<@([A-Z0-9]+)(?:\|([^<>]+))?>|<(#[A-Z0-9]+)\|([^<>]+)>|<!(channel|here|everyone)>|:([a-z0-9_+\-]+):|(https?:\/\/[^\s<>]+)|&(amp|lt|gt);/gi;
  const caption = node("p", "caption");
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const [token, url, label, user, userLabel, channel, channelLabel, broadcast, emojiId, plainUrl, entity] = match;
    caption.append(text.slice(end, match.index));
    const href = url || plainUrl;
    if (href) {
      try {
        const parsed = new URL(href.replaceAll("&amp;", "&"));
        caption.append(slackLink(parsed.href, label || parsed.hostname));
      } catch {
        caption.append(token);
      }
    } else if (user) caption.append(`@${people.get(user) || userLabel || data.slack_usernames?.[user] || user}`);
    else if (channel) caption.append(`#${channelLabel}`);
    else if (broadcast) caption.append(`@${broadcast}`);
    else if (emojiId) caption.append(emoji(emojiId));
    else caption.append({ amp: "&", lt: "<", gt: ">" }[entity.toLowerCase()]);
    end = match.index + token.length;
  }
  caption.append(text.slice(end));
  return caption;
}

function scoreContext(row, metric) {
  if (metric === "worst_run") {
    const format = new Intl.DateTimeFormat(undefined, {timeZone: data.timezone,
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
    return `${row.messages} shitposts · ${row.charlie_dominated} with more Charlies than Omegaluls · ${format.format(Number(row.run_start) * 1000)} – ${format.format(Number(row.run_end) * 1000)}`;
  }
  if (metric === "thread_margin") {
    return `${score(row.reply_omegaluls)} Omegaluls on the reply vs. ${score(row.parent_omegaluls)} on the parent post`;
  }
  if (metric === "redemption" && row.redemption_averages) {
    const [before, after] = row.redemption_averages.map(value => score(value));
    return `${before} first half → ${after} second half · average omegaluls per shitpost`;
  }
  return "";
}

function runEvidence(row) {
  const details = node("details", "run-evidence");
  details.append(node("summary", "", `${name(row)} · view ${row.messages} shitposts`));
  details.append(node("p", "muted", scoreContext(row, "worst_run")));
  for (const post of row.run_posts || []) {
    const item = node("p");
    const label = `${post.charlies} C / ${post.omegaluls} O · ${post.message.caption || "[attachment]"}`;
    item.append(post.message.permalink ? slackLink(post.message.permalink, label) : document.createTextNode(label));
    details.append(item);
  }
  return details;
}

function slideHeading(title, description) {
  const heading = node("div", "slide-heading");
  heading.append(node("h1", "", title), node("p", "slide-subtitle", description));
  return heading;
}

function postCard(row, metric, blind = false) {
  const message = row.message;
  const card = node("article", "post");
  const units = { thread_margin: " more Omegaluls", video_omegaluls: " Omegaluls", worst_run_post: " Charlies" };
  if (!blind) card.append(node("div", "post-rank", metric === "manual"
    ? `#${row.rank}` : `${score(row.score, metric)}${units[metric] || ""}`));
  const body = node("div", "post-body");
  const author = node("div", "author");
  const byline = node("div");
  byline.append(node("strong", "", name(row)));
  const date = timestamp.format(new Date(message.timestamp * 1000));
  byline.append(node("small", "", message.is_reply ? `Thread reply · ${date}` : date));
  author.append(avatar(row), byline);
  body.append(author);
  const context = blind ? "" : scoreContext(row, metric);
  if (context) body.append(node("p", "post-meta", context));
  if (message.caption) body.append(captionNodes(message.caption));
  const attachments = node("div", message.images.length === 2 ? "attachments paired" : "attachments");
  message.images.forEach((key, index) => {
    const asset = assets[key];
    const alt = `Attachment ${index + 1} from ${name(row)}’s post`;
    if (asset.mime.startsWith("video/")) {
      const video = node("video", "attachment");
      video.src = asset.url;
      video.controls = true;
      video.preload = "metadata";
      video.setAttribute("aria-label", alt);
      attachments.append(video);
    } else {
      attachments.append(picture(key, alt, "attachment"));
    }
  });
  if (attachments.childElementCount) body.append(attachments);
  const reactions = node("div", "reactions");
  (blind ? [] : message.reactions).forEach(reaction => {
    const chip = node("span", "reaction");
    chip.append(emoji(reaction.name, reaction.image), node("span", "", score(reaction.count)));
    reactions.append(chip);
  });
  if (reactions.childElementCount) body.append(reactions);
  card.append(body);
  return card;
}

function ranksFor(award) {
  if (award.nominationSlide || award.scope === "showcase") return [];
  return [...new Set(award.rows.map(row => row.rank))].sort((a, b) => b - a);
}

const cloudCleanups = [];

function winnersCloud(rows, animate, metric) {
  const cards = rows.map(row => {
    const winner = node("div", "tie-person");
    winner.setAttribute("role", "listitem");
    winner.append(avatar(row), winnerLabel(row, metric));
    return winner;
  });
  return packedCloud(cards, animate, "winner-cloud", "Winners");
}

function packedCloud(cards, animate, className, label, ordered = false) {
  const cloud = node("div", className);
  cloud.setAttribute("role", "list");
  cloud.setAttribute("aria-label", label);
  cloud.append(...cards);

  let frame;
  let previousSize;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const observer = new ResizeObserver(() => {
    const width = cloud.clientWidth;
    const size = `${width}:${cards.map(card => `${card.offsetWidth},${card.offsetHeight}`).join(";")}`;
    if (!width || size === previousSize) return;
    previousSize = size;
    cancelAnimationFrame(frame);
    const gap = 7;
    const padding = 12;
    const bodies = [...cloud.children].map((element, index) => {
      const bounds = element.getBoundingClientRect();
      return {
        element, width: bounds.width, height: bounds.height,
        phase: index * 2.39996,
        vx: Math.cos(index * 2.39996) * 4,
        vy: Math.sin(index * 2.39996) * 4
      };
    });
    const shelves = [];
    let shelf;
    for (const body of bodies) {
      if (!shelf || shelf.width + gap + body.width > width) {
        shelf = { bodies: [], width: 0, height: 0 };
        shelves.push(shelf);
      }
      shelf.width += (shelf.bodies.length ? gap : 0) + body.width;
      shelf.height = Math.max(shelf.height, body.height);
      shelf.bodies.push(body);
    }
    let y = padding;
    for (const [index, row] of shelves.entries()) {
      const slack = width - row.width;
      let x = slack * (.5 + Math.sin(index * 2.4) * .22);
      for (const body of row.bodies) {
        Object.assign(body, { x, y: y + (row.height - body.height) / 2,
          anchorX: x, anchorY: y + (row.height - body.height) / 2 });
        x += body.width + gap;
      }
      y += row.height + gap;
    }
    const height = y + padding - gap;
    cloud.style.height = `${height}px`;

    function paint() {
      for (const body of bodies) {
        body.element.style.transform = `translate(${body.x}px, ${body.y}px)`;
      }
    }

    // Damped springs draw each card inward. Offset targets and a decaying
    // impulse let the cluster settle asymmetrically without overlapping names.
    function step(tick) {
      for (const body of bodies) {
        const targetX = ordered ? body.anchorX : (width - body.width) / 2 + Math.cos(body.phase) * width * .22;
        const targetY = ordered ? body.anchorY : (height - body.height) / 2 + Math.sin(body.phase) * height * .27;
        const ripple = Math.sin(tick * .24 + body.phase) * Math.exp(-tick / 16);
        body.vx = (body.vx + (targetX - body.x) * .023 + ripple * .85) * .81;
        body.vy = (body.vy + (targetY - body.y) * .023 - ripple * 1.3) * .81;
        for (const [axis, speed, size, limit, cross, crossSize] of [
          ["x", "vx", "width", width, "y", "height"],
          ["y", "vy", "height", height, "x", "width"]
        ]) {
          let position = Math.max(0, Math.min(limit - body[size], body[axis] + body[speed]));
          for (const other of bodies) {
            if (other === body || body[cross] + body[crossSize] + gap <= other[cross]
                || other[cross] + other[crossSize] + gap <= body[cross]) continue;
            if (body[axis] + body[size] <= other[axis]) {
              position = Math.min(position, other[axis] - body[size] - gap);
            } else if (other[axis] + other[size] <= body[axis]) {
              position = Math.max(position, other[axis] + other[size] + gap);
            }
          }
          if (position !== body[axis] + body[speed]) body[speed] *= -.3;
          body[axis] = position;
        }
      }
    }

    if (animate && !motion.matches) {
      let tick = 0;
      const start = performance.now();
      function play(now) {
        const elapsed = Math.min(84, Math.floor((now - start) / (1000 / 60)));
        while (tick < elapsed) step(++tick);
        paint();
        if (tick < 84) frame = requestAnimationFrame(play);
      }
      frame = requestAnimationFrame(play);
    } else {
      for (let tick = 1; tick <= 84; tick++) step(tick);
    }
    paint();
    animate = false;
  });
  observer.observe(cloud);
  for (const card of cards) observer.observe(card);
  cloudCleanups.push(() => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  });
  return cloud;
}

function nominationSlide(wrap, award) {
  wrap.classList.add("nomination-slide");
  const description = [award.description, "Nominees · Who’s your pick?"].filter(Boolean).join(" · ");
  wrap.append(slideHeading(award.name, description));
  const rows = award.nominees || [];
  if (!rows.length) {
    wrap.append(node("p", "muted", "No qualifying nominees."));
    return;
  }
  const cloud = award.scope === "brother" ? winnersCloud(rows, true)
    : packedCloud(rows.map(row => postCard(row, award.metric, true)), true, "run-cloud", "Nominees");
  cloud.classList.add("nomination-cloud");
  cloud.setAttribute("aria-label", "Nominees");
  wrap.append(cloud);
}

function worstRunSlide(wrap, award, visible, animatedRank) {
  wrap.classList.add("run-slide");
  if (!visible.length) {
    wrap.append(node("p", "run-intro muted", "Three bad runs. Every shitpost. Reveal third place to begin."));
    return;
  }
  const featuredRank = visible[0];
  for (const row of award.rows.filter(row => row.rank === featuredRank)) {
    const group = node("section", "run-feature");
    const header = node("div", "run-winner");
    header.append(avatar(row), node("strong", "", `#${row.rank} · ${name(row)}`),
      node("span", "run-total", `${score(row.score)} Charlies`));
    group.append(header, node("p", "muted run-context", scoreContext(row, "worst_run")));
    const cards = row.run_posts.map((post, index) => {
      const card = postCard(post, "worst_run_post");
      card.querySelector(".post-rank").prepend(`${index + 1} / ${row.run_posts.length} · `);
      card.setAttribute("role", "listitem");
      card.setAttribute("aria-label", `Shitpost ${index + 1} of ${row.run_posts.length}`);
      return card;
    });
    group.append(packedCloud(cards, featuredRank === animatedRank, "run-cloud", `${name(row)}'s worst run`, true));
    wrap.append(group);
  }
  const previous = node("div", "run-previous");
  for (const row of award.rows.filter(row => visible.includes(row.rank) && row.rank !== featuredRank)) {
    const place = node("div", `run-place rank-${row.rank}`);
    place.append(avatar(row), node("strong", "", `#${row.rank} · ${name(row)}`),
      node("span", "", `${score(row.score)} Charlies · ${row.messages} shitposts`));
    previous.append(place);
  }
  if (previous.childElementCount) wrap.append(previous);
}

function winnerLabel(row, metric) {
  const label = metric === "reacted_messages"
    ? `${name(row)} · ${score(row.charlies)} Charlies · ${score(row.omegaluls)} Omegaluls`
    : name(row);
  return node("strong", "", label);
}

function showcaseSlide(wrap, award) {
  wrap.classList.add("showcase-slide");
  const day = award.day ? new Intl.DateTimeFormat("en-US", {dateStyle: "medium", timeZone: "UTC"})
    .format(new Date(`${award.day}T12:00:00Z`)) : "All archive days";
  wrap.append(slideHeading(award.name, [award.description, day,
    `${numbers.format(award.messages)} shitposts`].filter(Boolean).join(" · ")));
  const grid = node("div", "showcase-grid");
  for (const panel of award.panels) {
    const section = node("section", "showcase-panel");
    section.append(node("h2", "", panel.name), node("p", "muted", panel.description));
    if (!panel.rows.length) section.append(node("p", "muted", "No qualifying results"));
    if (panel.rows.length > 1) section.append(node("p", "showcase-tie", `${panel.rows.length} tied winners`));
    for (const row of panel.rows) {
      if (panel.scope !== "brother") {
        // Reuse post content without adding a podium rank or redundant raw score.
        const card = postCard(row, panel.metric);
        card.querySelector(".post-rank")?.remove();
        section.append(card);
      } else {
        const winner = node("div", "showcase-person");
        const details = node("div");
        details.append(node("strong", "", name(row)),
          node("p", "showcase-score", score(row.score, panel.metric)),
          node("small", "muted", `${row.messages} shitposts · ${row.omegaluls} Omegaluls · ${row.charlies} Charlies`));
        winner.append(avatar(row), details);
        section.append(winner);
      }
    }
    grid.append(section);
  }
  wrap.append(grid);
}

function awardSlide(wrap, award, animatedRank) {
  const ranks = ranksFor(award);
  const heading = slideHeading(award.name, award.description || "");
  wrap.append(heading);
  if (!ranks.length) {
    wrap.append(node("p", "muted", "No qualifying results."));
    return;
  }
  const visible = ranks.slice(0, revealed).reverse();
  if (award.metric === "worst_run") {
    worstRunSlide(wrap, award, visible, animatedRank);
    return;
  }
  if (award.scope !== "brother") {
    wrap.classList.add("post-slide");
    heading.classList.add("post-title");
    if (!visible.length) {
      const intro = node("div", "post-intro");
      intro.append(heading);
      wrap.append(intro);
      return;
    }
    const cards = node("div", "post-list");
    const corners = node("div", "post-corners");
    for (const rank of visible) {
      const rows = award.rows.filter(row => row.rank === rank);
      const featured = rank === visible[0];
      const group = featured ? cards : node("div", `post-corner rank-${rank}`);
      if (featured && rows.length > 1) {
        group.append(node("h2", "post-meta", `${rows.length} tied posts`));
      }
      for (const row of rows) {
        const slot = node("div", "post-slot");
        slot.dataset.post = award.rows.indexOf(row);
        slot.append(postCard(row, award.metric));
        group.append(slot);
      }
      if (!featured) corners.append(group);
    }
    wrap.append(cards);
    if (corners.childElementCount) wrap.append(corners);
    return;
  }
  if (ranks.length === 1) {
    wrap.classList.add("solo-slide");
    if (revealed) {
      const [row] = award.rows;
      const winner = node("section", "winner solo-winner");
      if (row.rank === animatedRank) winner.classList.add("reveal");
      const units = award.metric === "redemption" ? " more O per shitpost"
        : ["perfect_play", "worst_run"].includes(award.metric) ? " Charlies"
        : award.metric === "reacted_messages" ? " shitposts" : "";
      if (award.rows.length === 1) {
        winner.append(avatar(row), winnerLabel(row, award.metric));
      } else {
        const group = node("div", "joint-winners");
        for (const entry of award.rows) {
          const person = node("div", "winner");
          person.append(avatar(entry), winnerLabel(entry, award.metric));
          group.append(person);
        }
        winner.append(group, node("p", "muted", `${award.rows.length} tied winners`));
      }
      winner.append(node("p", "solo-score", `${score(row.score, award.metric)}${units}`));
      const context = scoreContext(row, award.metric);
      if (context) winner.append(node("p", "muted", context));
      for (const entry of award.rows) {
        if (entry.run_posts) winner.append(runEvidence(entry));
      }
      wrap.append(winner);
    }
    return;
  }
  wrap.classList.add("podium-slide");
  const positions = [2, 1, 3, ...ranks.filter(rank => rank > 3).reverse()].filter(rank => ranks.includes(rank));
  const podium = node("div", "podium");
  for (const rank of positions) {
    const shown = visible.includes(rank);
    const rows = award.rows.filter(row => row.rank === rank);
    const place = node("section", `place rank-${rank}${shown ? "" : " locked"}${rank === animatedRank ? " reveal" : ""}`);
    place.setAttribute("aria-label", `Place ${rank}${shown ? "" : ", hidden"}`);
    if (shown && rows.length === 1) {
      const winner = node("div", "winner");
      winner.append(avatar(rows[0]), winnerLabel(rows[0], award.metric));
      place.append(winner);
    }
    if (shown && rows.length > 1) {
      place.append(winnersCloud(rows, rank === animatedRank, award.metric));
    }
    const base = node("div", "base");
    if (shown) {
      const points = score(rows[0].score, award.metric);
      const units = award.metric === "redemption" ? " more O per shitpost"
        : ["perfect_play", "worst_run"].includes(award.metric) ? " Charlies"
        : award.metric === "reacted_messages" ? " shitposts" : "";
      const count = rows.length > 1 ? ` · ${rows.length} tied` : "";
      base.textContent = `${points}${units}${count}`;
    }
    place.append(base);
    if (shown) {
      for (const row of rows) {
        if (row.run_posts) place.append(runEvidence(row));
      }
    }
    podium.append(place);
  }
  wrap.append(podium);
}

const metrics = [
  ["elo", "Shitpost Elo*"],
  ["messages", "Shitposts"], ["omegaluls", "Omegaluls"], ["charlies", "Charlies"],
  ["total_reactions", "Total reactions"], ["ratio", "O/C ratio"],
  ["omegaluls_per_message", "Omegaluls per shitpost"],
  ["hits", "Hits (20+ omegaluls)"], ["hit_rate", "Hit rate"], ["best_message", "Best single shitpost O"],
  ["charlie_dominated", "Shitposts with more C than O"],
];

function eloNote() {
  return node("p", "muted", "* Shitpost Elo = 1,000 + 100 × (O − 2C) / (P + 15). O = total Omegaluls, C = total Charlies, P = shitposts, including zero-reaction posts. Each Charlie offsets two Omegaluls. The +15 pulls small samples toward 1,000 and gives posting volume diminishing returns. Thread-only replies are excluded.");
}

const activity = data.activity || [];
const dayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
function localDay(date) {
  const parts = Object.fromEntries(dayFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function dayDate(day) { return new Date(`${day}T12:00:00Z`); }
function prettyDay(day) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(dayDate(day));
}
const firstDay = period[0] || activity[0]?.day;
const lastDay = captured ? localDay(new Date(captured)) : activity.at(-1)?.day;
const seasonDays = [];
if (firstDay && lastDay) {
  const end = period[1] && period[1] < lastDay ? period[1] : lastDay;
  for (let date = dayDate(firstDay); date <= dayDate(end); date.setUTCDate(date.getUTCDate() + 1)) {
    seasonDays.push(date.toISOString().slice(0, 10));
  }
}
const postsByDay = new Map(seasonDays.map(day => [day, []]));
for (const post of activity) postsByDay.get(post.day)?.push(post);
const replayMetrics = [
  ["omegaluls", "Omegaluls"], ["charlies", "Charlies"], ["messages", "Shitposts"],
  ["ratio", "O/C ratio"], ["total_reactions", "Total reactions"],
  ["omegaluls_per_message", "Omegaluls per shitpost"], ["hits", "Hits (20+ O)"], ["hit_rate", "Hit rate"],
];
const rateMetrics = new Set(["ratio", "omegaluls_per_message", "hit_rate"]);
const lineColors = ["#ff79b7", "#79bbff", "#6de0bb", "#c5a0ff", "#ffce57"];
let replayMetric = "omegaluls";
let replayMinimum = 1;
let replayIndex = Math.max(0, seasonDays.length - 1);
let calendarMetric = "messages";
let calendarDay = [...postsByDay].sort((a, b) => b[1].length - a[1].length)[0]?.[0];

function emptyTotals() { return { messages: 0, omegaluls: 0, charlies: 0, total_reactions: 0, hits: 0 }; }
function addPost(totals, post) {
  totals.messages++;
  for (const key of ["omegaluls", "charlies", "total_reactions"]) totals[key] += post[key];
  totals.hits += Number(post.omegaluls >= 20);
}
function replayValue(totals, metric) {
  if (!totals.messages) return rateMetrics.has(metric) ? null : 0;
  if (metric === "ratio") return totals.charlies ? totals.omegaluls / totals.charlies : totals.omegaluls ? Infinity : null;
  if (metric === "omegaluls_per_message") return totals.omegaluls / totals.messages;
  if (metric === "hit_rate") return totals.hits / totals.messages;
  return totals[metric];
}
function replaySeries(metric, minimum) {
  const states = new Map(roster.map(row => [row.user, { row, totals: emptyTotals(), points: [] }]));
  for (const day of seasonDays) {
    for (const post of postsByDay.get(day)) {
      const state = states.get(post.user);
      if (state) addPost(state.totals, post);
    }
    for (const state of states.values()) {
      const value = rateMetrics.has(metric) && state.totals.messages < minimum ? null : replayValue(state.totals, metric);
      state.points.push({ value, messages: state.totals.messages, omegaluls: state.totals.omegaluls, charlies: state.totals.charlies });
    }
  }
  const frames = [];
  let slots = Array(5).fill(null);
  for (let index = 0; index < seasonDays.length; index++) {
    const eligible = [...states.values()].filter(state => state.points[index].messages >= minimum);
    const infinite = eligible.filter(state => state.points[index].value === Infinity);
    const top = eligible.filter(state => Number.isFinite(state.points[index].value))
      .sort((a, b) => b.points[index].value - a.points[index].value || name(a.row).localeCompare(name(b.row)))
      .slice(0, 5);
    const members = new Set(top.map(state => state.row.user));
    slots = slots.map(user => members.has(user) ? user : null);
    for (const state of top) {
      if (!slots.includes(state.row.user)) slots[slots.indexOf(null)] = state.row.user;
    }
    frames.push({ top, infinite, slots: [...slots] });
  }
  const contenders = new Set(frames.flatMap(frame => frame.top.map(state => state.row.user)));
  return { ...(frames.at(-1) || { top: [], infinite: [] }), frames,
    all: [...states.values()].filter(state => contenders.has(state.row.user)) };

}
// Shape-preserving cubic interpolation: smooth curves without invented peaks.
function replaySlopes(points) {
  return points.map((point, i) => {
    if (!Number.isFinite(point.value)) return 0;
    const before = i > 0 && Number.isFinite(points[i - 1].value) ? point.value - points[i - 1].value : null;
    const after = i + 1 < points.length && Number.isFinite(points[i + 1].value) ? points[i + 1].value - point.value : null;
    if (before === null) return after ?? 0;
    if (after === null) return before;
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  });
}
function replayInterpolated(points, slopes, index) {
  const left = Math.floor(index), t = index - left;
  const a = points[left]?.value;
  if (!Number.isFinite(a) || !t) return a;
  const b = points[left + 1]?.value;
  if (!Number.isFinite(b)) return null;
  return (2*t**3 - 3*t**2 + 1)*a + (t**3 - 2*t**2 + t)*slopes[left]
    + (-2*t**3 + 3*t**2)*b + (t**3 - t**2)*slopes[left + 1];
}
function metricText(value, metric) {
  if (value === Infinity) return "∞";
  if (value == null) return "—";
  return metric === "hit_rate" ? percent.format(value) : numbers.format(value);
}
function svgElement(tag, attrs = {}, text) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  return element;
}
function selectField(parent, label, choices, value) {
  const field = node("label", "view-field", label);
  const select = node("select");
  for (const [id, title] of choices) select.add(new Option(title, id));
  select.value = value;
  field.append(select); parent.append(field);
  return select;
}
function activityNote() {
  return node("p", "muted activity-note", `Root posts and replies shared to #shitpost, counted once. Dates use ${timezone}. Reactions are captured totals assigned to the post’s date, not a history of when reactions arrived. Archive through ${lastDay ? prettyDay(lastDay) : "capture"}.`);
}
function seasonReplay(wrap) {
  wrap.classList.add("explorer"); statsTabs(wrap);
  wrap.append(slideHeading("Season replay", "Five shitposters. One semester. Follow the lines, then rewind the season."));
  if (!activity.length || !seasonDays.length) { wrap.append(node("p", "muted", "No activity data. Rebuild the presentation from the archive.")); return; }
  const panel = node("section", "activity-panel");
  const fields = node("div", "view-controls");
  const metric = selectField(fields, "Track", replayMetrics, replayMetric);
  const minimum = selectField(fields, "Minimum posts by replay date", [1, 3, 5, 8, 10].map(n => [String(n), `${n}+ posts`]), replayMinimum);
  const chartHost = node("div", "replay-chart");
  const explanation = node("p", "muted replay-explanation");
  const legend = node("div", "replay-legend");
  const infinityNote = node("p", "muted");
  const transport = node("div", "replay-transport");
  const play = node("button", "primary", "Play season");
  const rangeField = node("label", "replay-range");
  rangeField.append(node("span", "sr-only", "Replay date"));
  const range = node("input"); range.type = "range"; range.min = 0; range.max = seasonDays.length - 1; range.step = "0.001"; range.value = replayIndex;
  const dateLabel = node("output", "replay-date");
  range.id = "replay-date"; dateLabel.htmlFor = range.id;
  rangeField.append(range); transport.append(play, rangeField, dateLabel);
  const openDay = node("button", "", "View day in calendar");
  openDay.addEventListener("click", () => { calendarDay = seasonDays[Math.floor(replayIndex)]; statsTab = "calendar"; render(); });
  panel.append(fields, explanation, chartHost, transport, legend, infinityNote, openDay);
  wrap.append(panel, activityNote());
  let frame = null;
  let series = [];
  let standings = [];
  let chart;
  let cursor, clipRect;
  const legendValues = [];
  const markers = [];
  const labels = [];
  const lineElements = [];
  const legendEntries = [];
  const x = index => 76 + index / Math.max(1, seasonDays.length - 1) * 740;
  function pause() { if (frame !== null) cancelAnimationFrame(frame); frame = null; play.textContent = "Play season"; play.setAttribute("aria-pressed", "false"); }
  cloudCleanups.push(pause);
  function updateDate(index) {
    replayIndex = Math.max(0, Math.min(seasonDays.length - 1, index)); range.value = replayIndex;
    const day = seasonDays[Math.floor(replayIndex)]; dateLabel.textContent = prettyDay(day);
    range.setAttribute("aria-valuetext", prettyDay(day));
    clipRect?.setAttribute("width", x(replayIndex) - 76 + 1);
    cursor?.setAttribute("x1", x(replayIndex)); cursor?.setAttribute("x2", x(replayIndex));
    const current = standings[Math.floor(replayIndex)];
    const members = new Set(current.top.map(state => state.row.user));
    infinityNote.hidden = replayMetric !== "ratio" || !current.infinite.length;
    infinityNote.textContent = `∞ O/C on this date (zero Charlies; outside the numeric graph): ${current.infinite.map(state => name(state.row)).join(", ")}.`;
    chart.setAttribute("aria-label", `Top five on ${prettyDay(day)}: ${current.top.map(state => name(state.row)).join(", ") || "no qualifying posts yet"}. Use the date slider for values.`);
    const visibleLabels = [];
    series.forEach((state, i) => {
      const active = members.has(state.row.user);
      const color = lineColors[current.slots.indexOf(state.row.user)];
      lineElements[i].setAttribute("visibility", active ? "visible" : "hidden");
      legendEntries[i].hidden = !active;
      if (active) {
        lineElements[i].setAttribute("stroke", color);
        markers[i].setAttribute("fill", color);
        labels[i].connector.setAttribute("stroke", color);
        labels[i].group.querySelector("rect").setAttribute("stroke", color);
        labels[i].group.querySelector("circle")?.setAttribute("fill", color);
        legendEntries[i].style.setProperty("--line-color", color);
        legendEntries[i].style.order = current.top.indexOf(state);
      }
      const point = state.points[Math.floor(replayIndex)];
      const interpolated = replayInterpolated(state.points, state.slopes, replayIndex);
      legendValues[i].textContent = metricText(point.value, replayMetric);
      legendValues[i].title = `${point.messages} shitposts · ${point.omegaluls} O · ${point.charlies} C`;
      markers[i].setAttribute("cx", x(replayIndex));
      markers[i].setAttribute("visibility", active && Number.isFinite(interpolated) ? "visible" : "hidden");
      labels[i].group.setAttribute("visibility", active && Number.isFinite(interpolated) ? "visible" : "hidden");
      if (active && Number.isFinite(interpolated)) {
        const cy = markers[i].toY(interpolated);
        markers[i].setAttribute("cy", cy);
        visibleLabels.push({ ...labels[i], cy, labelY: cy });
      }
    });
    // Spread nearby names vertically, keeping a fine connector to the real dot.
    visibleLabels.sort((a, b) => a.cy - b.cy);
    visibleLabels.forEach((label, i) => { label.labelY = Math.max(58, label.cy, i ? visibleLabels[i - 1].labelY + 34 : 58); });
    for (let i = visibleLabels.length - 1; i >= 0; i--) {
      const label = visibleLabels[i];
      label.labelY = Math.min(label.labelY, i === visibleLabels.length - 1 ? 354 : visibleLabels[i + 1].labelY - 34);
      label.group.setAttribute("transform", `translate(${x(replayIndex) + 12},${label.labelY - 15})`);
      label.connector.setAttribute("d", `M-12,${label.cy - label.labelY + 15} L0,15`);
    }
  }
  function draw() {
    pause(); replayMetric = metric.value; replayMinimum = Number(minimum.value);
    const result = replaySeries(replayMetric, replayMinimum); series = result.all; standings = result.frames;
    chartHost.replaceChildren(); legend.replaceChildren(); legendValues.length = 0; markers.length = 0; labels.length = 0; lineElements.length = 0; legendEntries.length = 0;
    const metricLabel = replayMetrics.find(([id]) => id === replayMetric)[1];
    explanation.textContent = `The top five by ${metricLabel.toLowerCase()} on the replay date. Newcomers take a departing person’s color; continuing leaders keep theirs. Minimum posts applies on that date. ${replayMetric === "ratio" ? "Finite ratios get lines; infinite ratios are listed separately. " : ""}Ties are broken by name.`;
    chart = svgElement("svg", { viewBox: "0 0 1100 440", role: "img" });
    const finite = series.flatMap(state => state.points.map(p => p.value)).filter(Number.isFinite);
    const max = Math.max(1, ...finite) * 1.08;
    const y = value => 362 - value / max * 308;
    for (let i = 0; i <= 4; i++) {
      const value = max * i / 4;
      chart.append(svgElement("line", { x1: 76, x2: 816, y1: y(value), y2: y(value), stroke: "currentColor", opacity: .15 }));
      chart.append(svgElement("text", { x: 64, y: y(value) + 5, "text-anchor": "end", class: "chart-label" }, metricText(value, replayMetric)));
    }
    chart.append(svgElement("text", { x: 76, y: 27, class: "chart-label" }, metricLabel));
    const ticks = [...new Set([0, ...seasonDays.flatMap((day, i) => day.endsWith("-01") ? [i] : []), seasonDays.length - 1])];
    let previousTick = -Infinity;
    ticks.forEach(i => {
      if (i - previousTick < seasonDays.length * .075 && i !== seasonDays.length - 1) return;
      if (i !== seasonDays.length - 1 && seasonDays.length - 1 - i < seasonDays.length * .075) return;
      previousTick = i;
      const text = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(dayDate(seasonDays[i]));
      chart.append(svgElement("text", { x: x(i), y: 400, "text-anchor": i === 0 ? "start" : i === seasonDays.length - 1 ? "end" : "middle", class: "chart-label" }, text));
    });
    const defs = svgElement("defs"), clip = svgElement("clipPath", { id: "replay-clip" });
    clipRect = svgElement("rect", { x: 75, y: 40, width: 741, height: 330 }); clip.append(clipRect); defs.append(clip); chart.append(defs);
    series.forEach((state, i) => {
      state.slopes = replaySlopes(state.points);
      let path = "", connected = false;
      state.points.forEach((point, index) => {
        if (!Number.isFinite(point.value)) { connected = false; return; }
        if (connected) {
          const previous = state.points[index - 1].value;
          const dx = (x(index) - x(index - 1)) / 3;
          path += `C${x(index - 1) + dx},${y(previous + state.slopes[index - 1] / 3)} ${x(index) - dx},${y(point.value - state.slopes[index] / 3)} ${x(index)},${y(point.value)} `;
        } else path += `M${x(index)},${y(point.value)} `;
        connected = true;
      });
      const line = svgElement("path", { d: path, fill: "none", stroke: lineColors[i % 5], "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "clip-path": "url(#replay-clip)", class: "replay-line" });
      chart.append(line); lineElements.push(line);
      const marker = svgElement("circle", { r: 4, fill: lineColors[i % 5], stroke: "var(--panel)", "stroke-width": 2 });
      marker.toY = y; markers.push(marker); chart.append(marker);
      const entry = node("button", "legend-entry"); entry.style.setProperty("--line-color", lineColors[i % 5]);
      const swatch = node("span", "line-swatch"); swatch.setAttribute("aria-hidden", "true");
      const value = node("strong", "legend-value"); legendValues.push(value);
      entry.append(swatch, node("span", "legend-name", name(state.row)), value);
      const group = svgElement("g", { class: "replay-dot-label", role: "button", tabindex: 0, "aria-label": `Open ${name(state.row)}’s stat sheet` });
      const connector = svgElement("path", { fill: "none", stroke: lineColors[i % 5], "stroke-width": 1, opacity: .5 });
      const title = name(state.row);
      const shortName = title.length > 27 ? title.slice(0, 26) + "…" : title;
      group.append(connector, svgElement("rect", { width: Math.min(254, 46 + shortName.length * 7.2), height: 30, rx: 15, fill: "var(--panel)", stroke: lineColors[i % 5], "stroke-width": 1 }));
      const avatarClip = svgElement("clipPath", { id: `replay-avatar-${i}` });
      avatarClip.append(svgElement("circle", { cx: 16, cy: 15, r: 12 })); defs.append(avatarClip);
      if (assets[state.row.avatar]?.url) {
        group.append(svgElement("image", { href: assets[state.row.avatar].url, x: 4, y: 3, width: 24, height: 24, preserveAspectRatio: "xMidYMid slice", "clip-path": `url(#replay-avatar-${i})` }));
      } else {
        group.append(svgElement("circle", { cx: 16, cy: 15, r: 12, fill: lineColors[i % 5] }),
          svgElement("text", { x: 16, y: 19, "text-anchor": "middle", class: "replay-avatar-initials" }, title.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("")));
      }
      group.append(svgElement("text", { x: 35, y: 20, class: "replay-dot-name" }, shortName), svgElement("title", {}, title));
      labels.push({ group, connector });
      const openProfile = () => { person = state.row.user; comparison = ""; statsTab = "comparison"; render(); };
      group.addEventListener("click", openProfile);
      group.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); openProfile(); } });
      entry.title = "Hover to highlight; click to open stat sheet";
      const highlight = active => { chart.querySelectorAll(".replay-line").forEach(other => { other.style.opacity = active && other !== line ? .15 : 1; }); };
      entry.addEventListener("mouseenter", () => highlight(true)); entry.addEventListener("mouseleave", () => highlight(false));
      entry.addEventListener("focus", () => highlight(true)); entry.addEventListener("blur", () => highlight(false));
      entry.addEventListener("click", () => { person = state.row.user; comparison = ""; statsTab = "comparison"; render(); });
      legend.append(entry); legendEntries.push(entry);
    });
    cursor = svgElement("line", { y1: 45, y2: 370, stroke: "var(--ink)", "stroke-dasharray": "5 5", opacity: .6 }); chart.append(cursor);
    labels.forEach(label => chart.append(label.group));
    chartHost.append(chart);
    if (!series.length) chartHost.append(node("p", "muted", "No qualifying finite values. Try a lower minimum or another metric."));
    updateDate(replayIndex);
  }
  range.addEventListener("input", () => { pause(); updateDate(Number(range.value)); });
  play.addEventListener("click", () => {
    if (frame !== null) { pause(); return; }
    if (replayIndex >= seasonDays.length - 1) updateDate(0);
    play.textContent = "Pause replay"; play.setAttribute("aria-pressed", "true");
    const startIndex = replayIndex;
    let started;
    function animate(now) {
      started ??= now;
      updateDate(startIndex + (now - started) / 160);
      if (replayIndex >= seasonDays.length - 1) pause();
      else frame = requestAnimationFrame(animate);
    }
    frame = requestAnimationFrame(animate);
  });
  metric.addEventListener("change", draw); minimum.addEventListener("change", draw); draw();
}

function dayMetric(posts, metric) {
  if (metric === "messages") return posts.length;
  if (metric === "authors") return new Set(posts.map(post => post.user).filter(Boolean)).size;
  return posts.reduce((sum, post) => sum + post[metric], 0);
}
function calendarMedia(body, post) {
  for (const preview of post.previews || []) {
    const quote = node("blockquote", "calendar-preview");
    if (preview.author_name) quote.append(node("strong", "", preview.author_name));
    if (preview.title) quote.append(captionNodes(preview.title));
    if (preview.text) quote.append(captionNodes(preview.text));
    const url = preview.title_link || preview.from_url;
    if (url && /^https?:\/\//i.test(url)) quote.append(slackLink(url, "Open original attachment"));
    if (preview.footer) quote.append(node("small", "muted", preview.footer));
    body.append(quote);
  }
  const attachments = node("div", "attachments");
  for (const item of post.media || []) {
    const asset = assets[item.asset];
    if (!asset) { attachments.append(node("p", "muted", `${item.name} · unavailable in archive`)); continue; }
    const figure = node("figure", "calendar-attachment");
    if (asset.mime.startsWith("video/") || asset.mime.startsWith("audio/")) {
      const player = node(asset.mime.startsWith("video/") ? "video" : "audio", "attachment");
      player.src = asset.url; player.controls = true; player.preload = "none";
      player.setAttribute("aria-label", item.name);
      figure.append(player);
    } else if (["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp", "image/bmp"].includes(asset.mime)) {
      const link = slackLink(asset.url, "");
      const image = picture(item.asset, item.name, "attachment");
      image.loading = "lazy"; link.append(image); figure.append(link);
    }
    const download = slackLink(asset.url, `Download original · ${item.name}`);
    download.setAttribute("download", "");
    const caption = node("figcaption"); caption.append(download); figure.append(caption);
    attachments.append(figure);
  }
  body.append(attachments);
  const reactions = node("div", "reactions");
  for (const reaction of post.reactions || []) {
    const chip = node("span", "reaction"); chip.title = reaction.name;
    chip.append(emoji(reaction.name, reaction.image), node("span", "", score(reaction.count)));
    reactions.append(chip);
  }
  body.append(reactions);
}
function channelCalendar(wrap) {
  wrap.classList.add("explorer"); statsTabs(wrap);
  wrap.append(slideHeading("Channel calendar", "Find the busy days, the big hits, and the posts behind them."));
  if (!activity.length || !seasonDays.length) { wrap.append(node("p", "muted", "No activity data. Rebuild the presentation from the archive.")); return; }
  const fields = node("div", "view-controls");
  const choices = [["messages", "Shitposts"], ["omegaluls", "Omegaluls"], ["charlies", "Charlies"], ["total_reactions", "Total reactions"], ["authors", "Distinct shitposters"]];
  const metric = selectField(fields, "Color days by", choices, calendarMetric);
  const scale = node("div", "calendar-scale");
  const months = node("div", "calendar-months");
  const detail = node("section", "calendar-detail activity-panel"); detail.id = "calendar-day-detail";
  const detailHeading = node("h2"); detailHeading.tabIndex = -1; detailHeading.id = "calendar-feed-heading";
  const detailSummary = node("p", "muted");
  const feed = node("div", "calendar-feed");
  feed.tabIndex = 0; feed.setAttribute("role", "region"); feed.setAttribute("aria-labelledby", detailHeading.id);
  detail.append(detailHeading, detailSummary, feed);
  wrap.append(fields, scale, months, detail, activityNote());
  function selectDay(day, focus = false) {
    calendarDay = day;
    months.querySelectorAll(".calendar-day").forEach(cell => cell.setAttribute("aria-pressed", cell.dataset.day === day));
    const posts = [...(postsByDay.get(day) || [])].sort((a, b) => Number(a.ts) - Number(b.ts));
    detailHeading.textContent = prettyDay(day);
    detailSummary.textContent = `${posts.length} shitposts · ${dayMetric(posts, "authors")} shitposters · ${dayMetric(posts, "omegaluls")} O · ${dayMetric(posts, "charlies")} C · ${dayMetric(posts, "total_reactions")} total reactions · Oldest first`;
    feed.replaceChildren();
    feed.scrollTop = 0;
    for (const post of posts) {
      const card = node("article", "calendar-post");
      const author = roster.find(row => row.user === post.user) || post;
      const heading = node("div", "author"), byline = node("div");
      byline.append(node("strong", "", name(author)), node("small", "", timestamp.format(new Date(Number(post.ts) * 1000))));
      heading.append(avatar(author), byline); card.append(heading);
      if (post.caption) card.append(captionNodes(post.caption));
      calendarMedia(card, post);
      card.append(node("p", "post-meta", `${post.omegaluls} Omegaluls · ${post.charlies} Charlies · ${post.total_reactions} total reactions`));
      if (post.permalink) card.append(slackLink(post.permalink, "Open post in Slack"));
      feed.append(card);
    }
    if (!posts.length) feed.append(node("p", "muted", "No shitposts in the archive for this day."));
    if (focus) { detailHeading.focus({ preventScroll: true }); detail.scrollIntoView({ behavior: "instant", block: "start" }); }
  }
  function drawMonths() {
    calendarMetric = metric.value; months.replaceChildren(); scale.replaceChildren(node("span", "", "Less"));
    for (let level = 0; level <= 4; level++) { const swatch = node("span", `heat-level-${level}`); swatch.setAttribute("aria-hidden", "true"); scale.append(swatch); }
    const max = Math.max(0, ...[...postsByDay.values()].map(posts => dayMetric(posts, calendarMetric)));
    scale.append(node("span", "", `More · max ${max} per day`));
    const metricLabel = choices.find(([key]) => key === calendarMetric)[1].toLowerCase();
    for (const month of [...new Set(seasonDays.map(day => day.slice(0, 7)))]) {
      const section = node("section", "calendar-month");
      section.append(node("h2", "", new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(dayDate(`${month}-01`))));
      const grid = node("div", "calendar-grid");
      for (const weekday of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) grid.append(node("span", "weekday", weekday));
      const offset = dayDate(`${month}-01`).getUTCDay();
      for (let i = 0; i < offset; i++) grid.append(node("span"));
      const daysInMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
      for (let n = 1; n <= daysInMonth; n++) {
        const day = `${month}-${String(n).padStart(2, "0")}`;
        if (!postsByDay.has(day)) { grid.append(node("span", "calendar-outside", n)); continue; }
        const posts = postsByDay.get(day); const value = dayMetric(posts, calendarMetric);
        const level = value ? Math.max(1, Math.ceil(value / max * 4)) : 0;
        const cell = node("button", `calendar-day heat-level-${level}`);
        cell.dataset.day = day; cell.setAttribute("aria-controls", detail.id);
        cell.setAttribute("aria-label", `${prettyDay(day)}: ${value} ${metricLabel}; ${posts.length} shitposts. View day.`);
        cell.title = `${prettyDay(day)} · ${value} ${metricLabel}`;
        cell.append(node("span", "calendar-number", n), node("span", "calendar-count", value));
        cell.addEventListener("click", () => selectDay(day, true)); grid.append(cell);
      }
      section.append(grid); months.append(section);
    }
    selectDay(postsByDay.has(calendarDay) ? calendarDay : seasonDays[0]);
  }
  metric.addEventListener("change", drawMonths); drawMonths();
}

function statsTabs(wrap) {
  const tabs = node("div", "stats-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Stats views");
  tabs.addEventListener("keydown", event => {
    const buttons = [...tabs.querySelectorAll('[role="tab"]')];
    const current = buttons.indexOf(event.target);
    if (current < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index].click();
  });
  for (const [id, label] of [["comparison", "Comparison"], ["leaderboards", "Leaderboards"], ["replay", "Season replay"], ["calendar", "Channel calendar"]]) {
    const tab = node("button", "", label);
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", statsTab === id);
    tab.tabIndex = statsTab === id ? 0 : -1;
    tab.addEventListener("click", () => { statsTab = id; render(); slideContent.querySelector(`[role="tab"][data-tab="${id}"]`)?.focus(); });
    tab.dataset.tab = id;
    tabs.append(tab);
  }
  wrap.append(tabs);
}

function scatterplot() {
  const section = node("section", "scatter-section");
  section.append(node("h2", "", "Omegaluls vs. Charlies"), node("p", "muted", "Bigger bubbles mean more shitposts. Select a bubble to view their stat sheet. Green: O ≥ C. Pink: C > O."));
  const chart = svgNode("svg", {viewBox:"0 0 1100 560", role:"group", "aria-label":"Omegaluls versus Charlies by shitposter"});
  const maxC = Math.max(1, ...roster.map(row => row.charlies || 0)) * 1.1;
  const maxO = Math.max(1, ...roster.map(row => row.omegaluls || 0)) * 1.1;
  const maxPosts = Math.max(1, ...roster.map(row => row.messages || 0));
  const x = value => 80 + value / maxC * 960;
  const y = value => 480 - value / maxO * 420;
  function label(text, x, y, anchor = "middle") {
    const item = svgNode("text", {x,y,"text-anchor":anchor,fill:"currentColor","font-size":14});
    item.textContent = text; chart.append(item);
  }
  for (let i = 0; i <= 5; i++) {
    const c = maxC * i / 5, o = maxO * i / 5;
    chart.append(svgNode("line", {x1:x(c),x2:x(c),y1:60,y2:480,stroke:"currentColor",opacity:.15}), svgNode("line", {x1:80,x2:1040,y1:y(o),y2:y(o),stroke:"currentColor",opacity:.15}));
    label(numbers.format(Math.round(c)),x(c),505);
    label(numbers.format(Math.round(o)),65,y(o)+5,"end");
  }
  label("Total Charlies",560,545);
  label("Total Omegaluls",80,30,"start");
  const equal = Math.min(maxC, maxO);
  chart.append(svgNode("line", {x1:x(0),y1:y(0),x2:x(equal),y2:y(equal),stroke:"currentColor","stroke-dasharray":"6 6",opacity:.5}));
  const detail = node("p", "scatter-detail", "Hover or focus a bubble to see their totals.");
  detail.setAttribute("aria-live", "polite");
  const tooltip = node("div", "scatter-tooltip");
  tooltip.hidden = true;
  section.append(tooltip);
  const prominent = new Set(["messages", "omegaluls", "charlies"].flatMap(metric =>
    [...roster].sort((a,b) => (b[metric] || 0) - (a[metric] || 0)).slice(0, 3).map(row => row.user)));
  function showTooltip(row, bubble) {
    tooltip.replaceChildren();
    const heading = node("div", "scatter-tooltip-person");
    heading.append(avatar(row), node("strong", "", name(row)));
    tooltip.append(heading);
    for (const [metric, title] of [["messages", "Shitposts"], ["omegaluls", "Omegaluls"], ["charlies", "Charlies"]]) {
      const line = node("div", "scatter-tooltip-stat");
      line.append(node("span", "", title), node("strong", "", score(row[metric])));
      tooltip.append(line);
    }
    tooltip.append(node("small", "", "Click to view stat sheet"));
    tooltip.hidden = false;
    const bounds = section.getBoundingClientRect();
    const point = bubble.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(bounds.width - tooltip.offsetWidth - 8, point.right - bounds.left + 12))}px`;
    tooltip.style.top = `${Math.max(8, point.top - bounds.top - tooltip.offsetHeight - 8)}px`;
  }
  [...roster].sort((a,b) => b.messages-a.messages).forEach(row => {
    const text = `${name(row)} · ${score(row.omegaluls)} Omegaluls · ${score(row.charlies)} Charlies · ${score(row.messages)} shitposts`;
    const bubble = svgNode("circle", {cx:x(row.charlies || 0),cy:y(row.omegaluls || 0),r:Math.max(5, 30 * Math.sqrt((row.messages || 0) / maxPosts)),fill:(row.omegaluls || 0) >= (row.charlies || 0) ? "#26977f" : "#c95d7c", "fill-opacity":.75,stroke:"var(--ink)","stroke-width":1,tabindex:0,role:"button","aria-label":text});

    bubble.addEventListener("mouseenter", () => { detail.textContent = text; showTooltip(row, bubble); });
    bubble.addEventListener("mouseleave", () => { tooltip.hidden = true; });
    bubble.addEventListener("focus", () => { detail.textContent = text; showTooltip(row, bubble); });
    bubble.addEventListener("blur", () => { tooltip.hidden = true; });
    function open() { person = row.user; comparison = ""; statsTab = "comparison"; render(); window.scrollTo(0,0); }
    bubble.addEventListener("click", open);
    bubble.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
    chart.append(bubble);
    if (prominent.has(row.user)) {
      const right = x(row.charlies || 0) > 900;
      const offset = Number(bubble.getAttribute("r")) + 6;
      const tag = svgNode("text", {x:x(row.charlies || 0) + (right ? -offset : offset),y:y(row.omegaluls || 0) + 5,"text-anchor":right ? "end" : "start",class:"scatter-name",fill:"currentColor","font-size":13,"pointer-events":"none"});
      tag.textContent = name(row); chart.append(tag);
    }
  });
  section.append(chart, detail);
  return section;
}

function pledgeCharts() {
  const section = node("section", "pledge-section");
  section.append(node("h2", "", "Pledge class share"), node("p", "muted", "Share of all channel shitposts and the reactions they received, grouped by the author's pledge class. Unmapped includes unresolved, excluded, and unclassified accounts."));
  const charts = node("div", "pledge-charts");
  const groups = data.pledge_classes || [];
  const colors = ["#247e73", "#c16b31", "#6568b0", "#b34f72", "#3784ae", "#8b7724", "#7a7a7a"];
  for (const [metric, label] of [["messages", "Shitposts"], ["omegaluls", "Omegaluls"], ["charlies", "Charlies"]]) {
    const card = node("figure", "pledge-chart");
    const total = groups.reduce((sum, group) => sum + group[metric], 0);
    card.append(node("figcaption", "", `${label} · ${score(total)} total`));
    const tooltip = node("div", "pledge-tooltip");
    tooltip.id = `pledge-tooltip-${metric}`;
    tooltip.setAttribute("role", "tooltip");
    tooltip.hidden = true;
    const svg = svgNode("svg", {viewBox:"-105 -25 430 270", role:"group", "aria-label":`${label} by pledge class; slices labeled with class names; hover or focus for details`});
    const hideTooltip = () => { tooltip.hidden = true; };
    function showTooltip(shape, text, event) {
      tooltip.textContent = text;
      tooltip.hidden = false;
      const box = card.getBoundingClientRect();
      const slice = shape.getBoundingClientRect();
      const x = event?.clientX ?? (slice.left + slice.width / 2);
      const y = event?.clientY ?? (slice.top + slice.height / 2);
      tooltip.style.left = `${Math.max(8, Math.min(x - box.left + 12, box.width - tooltip.offsetWidth - 8))}px`;
      tooltip.style.top = `${Math.max(8, Math.min(y - box.top + 12, box.height - tooltip.offsetHeight - 8))}px`;
    }
    card.addEventListener("pointerleave", hideTooltip);
    let angle = -Math.PI / 2;
    const legend = node("ul", "pledge-legend");
    const legendRows = [];
    const sliceLabels = [];
    groups.forEach((group, index) => {
      const value = group[metric];
      const share = total ? value / total : 0;
      const color = group.pledge_class === "Unmapped" ? "#7a7a7a" : colors[index % (colors.length - 1)];
      if (share > 0) {
        const end = angle + share * Math.PI * 2;
        const shape = share >= 1 ? svgNode("circle", {cx:110,cy:110,r:100,fill:color}) : svgNode("path", {
          d:`M110 110 L${110 + 100 * Math.cos(angle)} ${110 + 100 * Math.sin(angle)} A100 100 0 ${share > .5 ? 1 : 0} 1 ${110 + 100 * Math.cos(end)} ${110 + 100 * Math.sin(end)} Z`, fill:color, stroke:"var(--paper)", "stroke-width":2,
        });
        const description = `${group.pledge_class} · ${(share * 100).toFixed(1)}% · ${score(value)} ${label.toLowerCase()}`;
        shape.setAttribute("tabindex", "0");
        shape.setAttribute("role", "img");
        shape.setAttribute("aria-label", description);
        shape.setAttribute("aria-describedby", tooltip.id);
        shape.addEventListener("pointerenter", event => showTooltip(shape, description, event));
        shape.addEventListener("pointermove", event => showTooltip(shape, description, event));
        shape.addEventListener("pointerleave", hideTooltip);
        shape.addEventListener("focus", () => showTooltip(shape, description));
        shape.addEventListener("blur", hideTooltip);
        shape.addEventListener("click", event => showTooltip(shape, description, event));
        shape.addEventListener("keydown", event => { if (event.key === "Escape") hideTooltip(); });
        const middle = (angle + end) / 2;
        sliceLabels.push({name:group.pledge_class, side:Math.cos(middle) >= 0 ? 1 : -1,
          x:110 + 99 * Math.cos(middle), y:110 + 99 * Math.sin(middle),
          labelY:110 + 115 * Math.sin(middle)});
        svg.append(shape); angle = end;
      }
      const item = node("li");
      const swatch = node("span", "pledge-swatch"); swatch.style.backgroundColor = color;
      item.append(swatch, node("span", "", group.pledge_class), node("strong", "", `${(share * 100).toFixed(1)}%`), node("span", "muted", `(${score(value)})`));
      legendRows.push({ value, item });
    });
    // Lay out each side independently so small neighboring slices keep distinct labels.
    for (const side of [-1, 1]) {
      const labels = sliceLabels.filter(item => item.side === side).sort((a, b) => a.labelY - b.labelY);
      const gap = 22;
      labels.forEach((item, index) => {
        item.labelY = Math.max(0, item.labelY, index ? labels[index - 1].labelY + gap : 0);
      });
      for (let index = labels.length - 1; index >= 0; index--) {
        labels[index].labelY = Math.min(labels[index].labelY, index === labels.length - 1 ? 220 : labels[index + 1].labelY - gap);
      }
      for (const item of labels) {
        const elbowX = 110 + side * 112;
        const textX = 110 + side * 120;
        svg.append(svgNode("polyline", {points:`${item.x},${item.y} ${elbowX},${item.labelY} ${textX - side * 3},${item.labelY}`,
          fill:"none", stroke:"var(--ink)", "stroke-width":1, "pointer-events":"none", "aria-hidden":"true"}));
        const text = svgNode("text", {x:textX, y:item.labelY, "text-anchor":side > 0 ? "start" : "end",
          "dominant-baseline":"middle", fill:"var(--ink)", "font-size":14, "font-weight":600, "pointer-events":"none", "aria-hidden":"true"});
        text.textContent = item.name;
        svg.append(text);
      }
    }
    legendRows.sort((a, b) => b.value - a.value).forEach(({ item }) => legend.append(item));
    if (!total) card.append(node("p", "muted", "No mapped totals available."));
    card.append(svg, legend, tooltip); charts.append(card);
  }
  section.append(charts);
  return section;
}

function leaderboards(wrap) {
  wrap.classList.add("explorer");
  statsTabs(wrap);
  wrap.append(slideHeading("Leaderboards", "Every shitposter. Click a name to open their stat sheet and compare."));
  const board = node("section", "leaderboard");
  const pickers = node("div", "pickers");
  const field = node("label", "", "Rank by");
  const select = node("select");
  for (const [metric, label] of metrics) select.add(new Option(label, metric));
  select.value = leaderboardMetric;
  field.append(select); pickers.append(field);
  const results = node("div");
  function updateLeaderboard() {
    leaderboardMetric = select.value;
    const metric = leaderboardMetric;
    const title = metrics.find(([key]) => key === metric)[1];
    const table = node("table", "stats");
    const header = node("tr");
    for (const label of ["Rank", "Shitposter", title]) {
      const cell = node("th", "", label);
      cell.scope = "col";
      header.append(cell);
    }
    const head = node("thead"); head.append(header); table.append(head);
    const body = node("tbody");
    const valueOf = row => row[metric] == null ? null : Number(row[metric]);
    const ranked = [...roster].sort((a, b) => {
      const av = valueOf(a), bv = valueOf(b);
      if (av === bv) return name(a).localeCompare(name(b));
      if (av === null) return 1;
      if (bv === null) return -1;
      return av > bv ? -1 : 1;
    });
    let rank = 0;
    let previous;
    ranked.forEach((row, index) => {
      const value = valueOf(row);
      if (index === 0 || value !== previous) rank = index + 1;
      previous = value;
      const line = node("tr");
      const cell = node("td");
      const link = node("button", "profile-link");
      link.append(avatar(row), node("span", "", name(row)));
      link.addEventListener("click", () => {
        person = row.user; comparison = ""; statsTab = "comparison"; render(); window.scrollTo(0,0);
      });
      cell.append(link);
      line.append(node("td", "", value === null ? "—" : rank), cell, node("td", "", score(row[metric], metric)));
      body.append(line);
    });
    table.append(body);
    const scroll = node("div", "leaderboard-scroll");
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", title);
    scroll.append(table);
    results.replaceChildren(scroll);
  }
  select.addEventListener("change", updateLeaderboard);
  board.append(pickers, results, eloNote());
  updateLeaderboard();
  wrap.append(pledgeCharts(), scatterplot(), board);
}

function explorer(wrap) {
  statsTabs(wrap);
  wrap.classList.add("explorer");
  wrap.append(slideHeading("Comparison", "View a stat sheet or compare two shitposters."));
  if (!roster.length) {
    wrap.append(node("p", "muted", "No qualifying brother stats."));
    return;
  }
  const pickers = node("div", "pickers");
  const profiles = node("div", "profiles");
  const primary = picker("Brother", person, "", comparison);
  const secondary = picker("Compare with", comparison, "Choose a brother", person);
  const shareField = node("label", "pc-share-toggle");
  const shareCheckbox = node("input");
  shareCheckbox.type = "checkbox";
  shareCheckbox.checked = showPcShare;
  shareField.append(shareCheckbox, document.createTextNode("Show share of own PC"));
  const shareNote = node("p", "muted", "Percentages show your contribution to your own pledge class’s totals for counts. Rates, ratios, and personal bests have no PC share. — means the class has no total or the brother has no mapped PC.");
  shareNote.hidden = !showPcShare;
  shareCheckbox.addEventListener("change", () => {
    showPcShare = shareCheckbox.checked;
    shareNote.hidden = !showPcShare;
    updateProfiles();
  });
  function updateProfiles() {
    person = primary.value;
    comparison = secondary.value;
    for (const option of primary.options) option.disabled = option.value === comparison;
    for (const option of secondary.options) option.disabled = option.value === person;
    const selected = [person, comparison].map(id => roster.find(row => row.user === id)).filter(Boolean);
    profiles.replaceChildren(statsTable(selected));
  }
  primary.addEventListener("change", updateProfiles);
  secondary.addEventListener("change", updateProfiles);
  function picker(label, value, placeholder, excluded) {
    const field = node("label", "", label);
    const select = node("select");
    if (placeholder) select.add(new Option(placeholder, ""));
    for (const row of roster) {
      const option = new Option(name(row), row.user);
      option.disabled = row.user === excluded;
      select.add(option);
    }
    select.value = value;
    field.append(select);
    pickers.append(field);
    return select;
  }
  wrap.append(pickers, shareField, shareNote, profiles, eloNote(), node("p", "muted", "O/C ratio is omegaluls divided by Charlies. ∞ means omegaluls with zero Charlies. — means neither reaction was received. Ratio bars show omegaluls as a share of both reactions."));
  updateProfiles();
}

const pcShareMetrics = new Set(["messages", "omegaluls", "charlies", "total_reactions", "hits", "charlie_dominated"]);
function pcShare(row, metric) {
  if (!row.pledge_class || row.pledge_class === "Unmapped") return null;
  const total = roster.filter(entry => entry.pledge_class === row.pledge_class)
    .reduce((sum, entry) => sum + (entry[metric] || 0), 0);
  return total > 0 ? row[metric] / total : null;
}

function statsTable(selected) {
  const table = node("table", "stats");
  const heading = node("thead");
  const columns = node("tr");
  columns.append(node("th", "", "Metric"));
  for (const row of selected) {
    const column = node("th");
    column.scope = "col";
    column.append(avatar(row), node("span", "", name(row)));
    column.append(node("small", "pledge-profile", `${row.pledge_class || "Unmapped pledge class"}${row.school_year ? ` · Year ${row.school_year}` : ""}`));
    columns.append(column);
  }
  heading.append(columns);
  const body = node("tbody");
  for (const [metric, label] of metrics) {
    const line = node("tr");
    const title = node("th", "", label);
    title.scope = "row";
    line.append(title);
    for (const row of selected) {
      const cell = node("td", "", score(row[metric], metric));
      if (showPcShare && pcShareMetrics.has(metric)) {
        const share = pcShare(row, metric);
        cell.append(node("small", "pc-share", share === null ? "— of PC" : `${percent.format(share)} of PC`));
      }
      if (selected.length > 1 && row[metric] != null) {
        const bar = node("meter");
        bar.min = metric === "elo" ? Math.min(0, ...selected.map(entry => entry[metric])) : 0;
        bar.max = metric === "ratio" ? 1 : Math.max(1e-9, ...selected.map(entry => entry[metric]));
        bar.value = metric === "ratio" ? row.approval_share : row[metric];
        bar.setAttribute("aria-label", `${metric === "ratio" ? "Omegalul share" : label} for ${name(row)}`);
        cell.append(bar);
      }
      line.append(cell);
    }
    body.append(line);
  }
  table.append(heading, body);
  return table;
}

function intro(wrap) {
  wrap.classList.add("intro");
  const year = period[0]?.slice(0, 4);
  const channel = year ? `#shitpost · ${year}` : "#shitpost";
  const cutoff = captured ? ` · Archive through ${captureDate.format(new Date(captured))}` : "";
  const heading = slideHeading("Shitpost Awards", channel + cutoff);
  const title = heading.querySelector("h1");
  title.setAttribute("aria-label", title.textContent);
  const word = node("span", "intro-word");
  word.setAttribute("aria-hidden", "true");
  Array.from("Shitpost").forEach((letter, index) => {
    const glyph = node("span", "intro-letter", letter);
    glyph.style.setProperty("--letter-index", index);
    word.append(glyph);
  });
  const subtitle = node("span", "intro-word", "Awards");
  subtitle.setAttribute("aria-hidden", "true");
  title.replaceChildren(word, subtitle);
  const crest = document.getElementById("crest-template").content.firstElementChild.cloneNode(true);
  wrap.append(crest, heading);
  const totals = node("div", "totals");
  for (const [key, label] of [["messages", "Shitposts"], ["omegaluls", "Omegaluls"], ["charlies", "Charlies"]]) {
    const item = node("div", "total");
    item.append(node("strong", "", score(summary[key])), node("span", "", label));
    totals.append(item);
  }
  wrap.append(totals, node("p", "muted", `${score(summary.posts)} root posts and ${score(summary.replies)} replies shared to the channel. Reaction totals cover those shitposts.`),
              node("p", "muted", "Use the left and right arrow keys to go back or advance. Space advances the show."));
}

function springToLayout(element, before) {
  const after = element.getBoundingClientRect();
  const x = before ? before.left - after.left : 0;
  const y = before ? before.top - after.top : 24;
  const scaleX = before ? before.width / after.width : .98;
  const scaleY = before ? before.height / after.height : .98;
  const frames = [];
  let distance = 1;
  let velocity = 0;
  for (let tick = 0; tick < 52; tick++) {
    // Reflect at the destination, so the title and cards stay within their travel bounds.
    frames.push({
      transform: `translate(${x * distance}px, ${y * distance}px) scale(${1 + (scaleX - 1) * distance}, ${1 + (scaleY - 1) * distance})`,
      opacity: before ? 1 : Math.min(1, tick / 10)
    });
    velocity = (velocity - distance * .045) * .82;
    distance += velocity;
    if (distance < 0) {
      distance = 0;
      velocity *= -.3;
    }
  }
  frames.push({ transform: "none", opacity: 1 });
  element.animate(frames, { duration: 52 * 1000 / 60 });
}

function fitPostSlide(wrap) {
  // Keep showcase headings readable while shrinking the complete panel grid.
  // Measuring the full content also handles tied posts and multiple attachments.
  const content = wrap.querySelector(".showcase-grid") || wrap;
  const fit = () => {
    content.style.width = "";
    content.style.zoom = "";
    const padding = getComputedStyle(stage);
    const { width, height } = content.getBoundingClientRect();
    const headingHeight = wrap.getBoundingClientRect().height - height;
    const available = window.innerHeight - stage.offsetTop - controls.offsetHeight
      - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom)
      - headingHeight - 8; // Leave room for panel shadows and rounding.
    if (available > 0 && height > available) {
      content.style.width = `${width}px`;
      content.style.zoom = available / height;
    }
  };
  fit();
  window.addEventListener("resize", fit);
  wrap.addEventListener("load", fit, true);
  wrap.addEventListener("loadedmetadata", fit, true);
  const cloud = wrap.querySelector(".nomination-cloud");
  const observer = cloud && new ResizeObserver(fit);
  if (observer) observer.observe(cloud);
  document.fonts.addEventListener("loadingdone", fit);
  cloudCleanups.push(() => {
    observer?.disconnect();
    window.removeEventListener("resize", fit);
    document.fonts.removeEventListener("loadingdone", fit);
  });
}

function render(animatedRank) {
  for (const cleanup of cloudCleanups.splice(0)) cleanup();
  const wrap = node("div", "wrap");
  const award = awards[slide - 1];
  const ranks = award ? ranksFor(award) : [];
  if (exploring) {
    if (statsTab === "leaderboards") leaderboards(wrap);
    else if (statsTab === "replay") seasonReplay(wrap);
    else if (statsTab === "calendar") channelCalendar(wrap);
    else explorer(wrap);
  }
  else if (award?.nominationSlide) nominationSlide(wrap, award);
  else if (award?.scope === "showcase") showcaseSlide(wrap, award);
  else if (award) awardSlide(wrap, award, animatedRank);
  else intro(wrap);
  const movePosts = animatedRank && wrap.classList.contains("post-slide")
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const previousTitle = movePosts && slideContent.querySelector(".post-intro .post-title")?.getBoundingClientRect();
  const previousPosts = new Map();
  if (movePosts) {
    for (const slot of slideContent.querySelectorAll(".post-slot")) {
      previousPosts.set(slot.dataset.post, slot.getBoundingClientRect());
    }
  }
  slideContent.replaceChildren(wrap);
  mode.textContent = exploring ? "Return to show" : "Explore stats";
  controls.hidden = exploring;
  jump.value = slide;
  progress.textContent = `Slide ${slide + 1} / ${awards.length + 1}`;
  back.disabled = slide === 0;
  let revealLabel = `Reveal #${ranks[revealed]}`;
  if (award && ranks.length === 1 && award.rows.length > 1) revealLabel = "Reveal winners";
  else if (award?.rows.length === 1) revealLabel = "Reveal winner";
  const nextLabel = award?.nominationSlide ? "Show podium" : ranks[revealed] ? revealLabel
    : slide === awards.length ? "Explore stats" : slide === 0 ? "Start show" : "Next award";
  next.setAttribute("aria-label", nextLabel);
  next.title = nextLabel;
  if (wrap.querySelector(".post-list, .showcase-grid") || wrap.classList.contains("nomination-slide")) fitPostSlide(wrap);
  if (movePosts) {
    if (previousTitle) springToLayout(wrap.querySelector(".post-title"), previousTitle);
    for (const slot of wrap.querySelectorAll(".post-slot")) {
      const before = previousPosts.get(slot.dataset.post);
      if (before || slot.closest(".post-list")) springToLayout(slot, before);
    }
  }
}

function goTo(index, revealAll = false) {
  slide = index;
  revealed = revealAll && index > 0 ? ranksFor(awards[index - 1]).length : 0;
  render();
  window.scrollTo(0, 0);
}

function toggleMode() {
  exploring = !exploring;
  syncSound();
  render();
  stage.focus();
  window.scrollTo(0, 0);
}

function advance() {
  const award = awards[slide - 1];
  if (award && revealed < ranksFor(award).length) {
    revealed += 1;
    const rank = ranksFor(award)[revealed - 1];
    fanfare(rank);
    render(rank);
    const names = award.rows.filter(row => row.rank === rank).map(name);
    if (award.rows.length === 1) {
      announcement.textContent = `Winner: ${names[0]}.`;
      return;
    }
    announcement.textContent = names.length > 3
      ? `Place ${rank}: ${names.length} tied. Winner names are listed on the slide.`
      : `Place ${rank}: ${names.join(", ")}.`;
  } else if (slide < awards.length) {
    goTo(slide + 1);
    announcement.textContent = awards[slide - 1].name;
  }
  else { statsTab = "leaderboards"; toggleMode(); }
}

jump.add(new Option("Opening slide", "0"));
// Keep the menu in the same order as the rules file and the show itself.
awards.forEach((award, index) => {
  jump.add(new Option(award.name + (award.nominationSlide ? " · Nominees" : ""), index + 1));
});
jump.addEventListener("change", () => {
  goTo(Number(jump.value));
  stage.focus();
});
next.addEventListener("click", advance);
back.addEventListener("click", () => {
  if (slide > 0) {
    goTo(slide - 1, true);
    if (back.disabled) next.focus();
    announcement.textContent = awards[slide - 1]?.name || "Opening slide";
  }
});
mode.addEventListener("click", toggleMode);
document.addEventListener("keydown", event => {
  if (exploring || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.target.closest("select,input,textarea") ||
      (event.code === "Space" && event.target.closest("button,a"))) return;
  if (event.key === "ArrowRight" || event.code === "Space") {
    event.preventDefault();
    advance();
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    back.click();
  }
});
render();
