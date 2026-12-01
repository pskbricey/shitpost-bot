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
const { awards, brothers, assets, period, captured, summary, timezone } = data;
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

function name(row) {
  return row.name || row.user || "Unknown";
}

function score(value, metric) {
  if (value == null) return "—";
  if (value === "Infinity") return "∞";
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

const standardEmoji = {
  heart: "❤️", question: "❓", grey_question: "❔", laughing: "😆", joy: "😂",
  skull: "💀", fire: "🔥", eyes: "👀", "+1": "👍", thumbsup: "👍", "-1": "👎",
  sob: "😭", cry: "😢", clap: "👏", pray: "🙏", thinking_face: "🤔",
  face_with_raised_eyebrow: "🤨", confused: "😕", confounded: "😖", interrobang: "⁉️",
  tada: "🎉", hundred: "💯", "100": "💯", rocket: "🚀", white_check_mark: "✅",
  rolling_on_the_floor_laughing: "🤣", facepalm: "🤦", warning: "⚠️",
  face_with_bags_under_eyes: "🫩", scream: "😱", angry: "😠", grimacing: "😬", sunglasses: "😎", skull_and_crossbones: "☠️",
};
const people = new Map(roster.map(row => [row.user, name(row)]));
const timestamp = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone });
const captureDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: timezone });

function emoji(id, key = `emoji/${id}`) {
  if (assets[key]) return picture(key, id);
  const element = node("span", "", Object.hasOwn(standardEmoji, id) ? standardEmoji[id] : id.replaceAll("_", " "));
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
    } else if (user) caption.append(`@${people.get(user) || userLabel || user}`);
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
  if (metric === "thread_margin") {
    return `${score(row.reply_omegaluls)} Omegaluls on the reply vs. ${score(row.parent_omegaluls)} on the parent post`;
  }
  if (metric === "redemption" && row.redemption_averages) {
    const [before, after] = row.redemption_averages.map(value => score(value));
    return `${before} first half → ${after} second half · average omegaluls per shitpost`;
  }
  return "";
}

function awardDescription(award) {
  const subject = { brother: "across their shitposts", message: "on one shitpost", reply: "on one thread reply" }[award.scope];
  const descriptions = {
    emoji: `${award.emojis.map(id => ({ omegalul: "Omegaluls", zodiac_charlie: "Charlies", this_word: "“This” reactions" }[id] || `:${id}:`)).join(" + ")} ${subject}`,
    total_reactions: `Total reactions ${subject}`,
    messages: "Total shitposts shared to the channel",
    perfect_play: "Zero Charlies",
    omegaluls_per_message: `${award.order === "asc" ? "Lowest" : "Highest"} average Omegaluls per shitpost`,
    charlies_per_shitpost: "Average Charlies per shitpost",
    permaban: "Charlies per Omegalul · 20+ combined Charlies and Omegaluls",
    hits: "Shitposts that received 20 or more Omegaluls",
    charlie_dominated: "Shitposts that received more Charlies than Omegaluls",
    reply_omegaluls: "Total Omegaluls on thread replies",
    video_omegaluls: "Omegaluls on one video shitpost",
    one_hit_wonder: "Omegaluls on their only shitpost",
    redemption: "Increase in average Omegaluls per shitpost from the first half to the second half",
    thread_margin: "Omegaluls on a thread reply minus Omegaluls on its parent post",
    ratio: "Omegaluls per Charlie",
    approval_share: "Omegaluls as a share of combined Omegaluls and Charlies",
    reactions_per_message: "Average reactions per shitpost",
    hit_rate: "Share of shitposts that received 20 or more Omegaluls",
    divisive: "Shitposts with at least five Omegaluls and five Charlies",
    best_message: "Omegaluls on their highest-scoring shitpost",
    replies: `Thread replies generated ${subject}`,
  };
  const minimum = award.metric === "reply_omegaluls" ? "thread replies" : "shitposts";
  return descriptions[award.metric] + (award.min_messages > 1 ? ` · ${award.min_messages}+ ${minimum}` : "");
}

function slideHeading(title, description) {
  const heading = node("div", "slide-heading");
  heading.append(node("h1", "", title), node("p", "slide-subtitle", description));
  return heading;
}

function postCard(row, metric) {
  const message = row.message;
  const card = node("article", "post");
  const units = { thread_margin: " more Omegaluls", video_omegaluls: " Omegaluls" };
  card.append(node("div", "post-rank", `${score(row.score, metric)}${units[metric] || ""}`));
  const body = node("div", "post-body");
  const author = node("div", "author");
  const byline = node("div");
  byline.append(node("strong", "", name(row)));
  const date = timestamp.format(new Date(message.timestamp * 1000));
  byline.append(node("small", "", message.is_reply ? `Thread reply · ${date}` : date));
  author.append(avatar(row), byline);
  body.append(author);
  const context = scoreContext(row, metric);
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
  const extraReactions = node("div", "reactions");
  message.reactions.forEach((reaction, index) => {
    const chip = node("span", "reaction");
    chip.append(emoji(reaction.name, reaction.image), node("span", "", score(reaction.count)));
    (index < 8 ? reactions : extraReactions).append(chip);
  });
  if (reactions.childElementCount) body.append(reactions);
  if (extraReactions.childElementCount) {
    const details = node("details", "reaction-details");
    details.append(node("summary", "", `Show ${extraReactions.childElementCount} more reaction types`), extraReactions);
    body.append(details);
  }
  card.append(body);
  return card;
}

function ranksFor(award) {
  return [...new Set(award.rows.map(row => row.rank))].sort((a, b) => b - a);
}

const cloudCleanups = [];

function winnersCloud(rows, animate) {
  const cloud = node("div", "winner-cloud");
  cloud.setAttribute("role", "list");
  cloud.setAttribute("aria-label", "Winners");
  for (const row of rows) {
    const winner = node("div", "tie-person");
    winner.setAttribute("role", "listitem");
    winner.append(avatar(row), node("strong", "", name(row)));
    cloud.append(winner);
  }

  let frame;
  let previousWidth;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const observer = new ResizeObserver(() => {
    const width = cloud.clientWidth;
    if (!width || width === previousWidth) return;
    previousWidth = width;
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
        Object.assign(body, { x, y: y + (row.height - body.height) / 2 });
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
        const targetX = (width - body.width) / 2 + Math.cos(body.phase) * width * .22;
        const targetY = (height - body.height) / 2 + Math.sin(body.phase) * height * .27;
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
  cloudCleanups.push(() => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  });
  return cloud;
}

function awardSlide(wrap, award, animatedRank) {
  const ranks = ranksFor(award);
  const heading = slideHeading(award.name, awardDescription(award));
  wrap.append(heading);
  if (!ranks.length) {
    wrap.append(node("p", "muted", "No qualifying results."));
    return;
  }
  const visible = ranks.slice(0, revealed).reverse();
  if (award.metric === "perfect_play") {
    wrap.classList.add("perfect-play-slide");
    const group = node("section", "perfect-play");
    if (revealed) group.append(winnersCloud(award.rows, Boolean(animatedRank)));
    wrap.append(group);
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
      const units = award.metric === "redemption" ? " more O per shitpost" : "";
      if (award.rows.length === 1) {
        winner.append(avatar(row), node("strong", "", name(row)));
      } else {
        const group = node("div", "joint-winners");
        for (const entry of award.rows) {
          const person = node("div", "winner");
          person.append(avatar(entry), node("strong", "", name(entry)));
          group.append(person);
        }
        winner.append(group, node("p", "muted", `${award.rows.length} tied winners`));
      }
      winner.append(node("p", "solo-score", `${score(row.score, award.metric)}${units}`));
      const context = scoreContext(row, award.metric);
      if (context) winner.append(node("p", "muted", context));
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
      winner.append(avatar(rows[0]), node("strong", "", name(rows[0])));
      place.append(winner);
    }
    if (shown && rows.length > 1) {
      place.append(winnersCloud(rows, rank === animatedRank));
    }
    const base = node("div", "base");
    if (shown) {
      const points = score(rows[0].score, award.metric);
      const units = award.metric === "redemption" ? " more O per shitpost" : "";
      const count = rows.length > 1 ? ` · ${rows.length} tied` : "";
      base.textContent = `${points}${units}${count}`;
    }
    place.append(base);
    podium.append(place);
  }
  wrap.append(podium);
}

const metrics = [
  ["messages", "Shitposts"], ["omegaluls", "Omegaluls"], ["charlies", "Charlies"],
  ["total_reactions", "Total reactions"], ["ratio", "O/C ratio"],
  ["omegaluls_per_message", "Omegaluls per shitpost"], ["reactions_per_message", "Reactions per shitpost"],
  ["hits", "Hits (20+ omegaluls)"], ["hit_rate", "Hit rate"], ["best_message", "Best single shitpost O"],
  ["charlie_dominated", "Shitposts with more C than O"], ["divisive", "Divisive shitposts (5+ O and C)"],
  ["replies", "Thread replies generated"],
];

function explorer(wrap) {
  wrap.classList.add("explorer");
  wrap.append(slideHeading("Brother explorer", "Compare shitpost and reaction stats by brother."));
  if (!roster.length) {
    wrap.append(node("p", "muted", "No qualifying brother stats."));
    return;
  }
  const pickers = node("div", "pickers");
  const profiles = node("div", "profiles");
  const primary = picker("Brother", person, "", comparison);
  const secondary = picker("Compare with", comparison, "Choose a brother", person);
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
  wrap.append(pickers, profiles, node("p", "muted", "O/C ratio is omegaluls divided by Charlies. ∞ means omegaluls with zero Charlies. — means neither reaction was received. Ratio bars show omegaluls as a share of both reactions."));
  updateProfiles();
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
      if (selected.length > 1 && row[metric] != null) {
        const bar = node("meter");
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
  const fit = () => {
    wrap.style.width = "";
    wrap.style.zoom = "";
    const padding = getComputedStyle(stage);
    const available = window.innerHeight - stage.offsetTop - controls.offsetHeight
      - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom);
    const { width, height } = wrap.getBoundingClientRect();
    if (available > 0 && height > available) {
      wrap.style.width = `${width}px`;
      wrap.style.zoom = available / height;
    }
  };
  fit();
  window.addEventListener("resize", fit);
  wrap.addEventListener("load", fit, true);
  wrap.addEventListener("loadedmetadata", fit, true);
  document.fonts.addEventListener("loadingdone", fit);
  cloudCleanups.push(() => {
    window.removeEventListener("resize", fit);
    document.fonts.removeEventListener("loadingdone", fit);
  });
}

function render(animatedRank) {
  for (const cleanup of cloudCleanups.splice(0)) cleanup();
  const wrap = node("div", "wrap");
  const award = awards[slide - 1];
  const ranks = award ? ranksFor(award) : [];
  if (exploring) explorer(wrap);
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
  if (award?.metric === "perfect_play") revealLabel = "Reveal winners";
  else if (award?.rows.length === 1) revealLabel = "Reveal winner";
  const nextLabel = ranks[revealed] ? revealLabel
    : slide === awards.length ? "Explore stats" : slide === 0 ? "Start show" : "Next award";
  next.setAttribute("aria-label", nextLabel);
  next.title = nextLabel;
  if (wrap.querySelector(".post-list")) fitPostSlide(wrap);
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
    if (award.metric === "perfect_play") {
      announcement.textContent = `Perfect Play winners: ${names.join(", ")}.`;
      return;
    }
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
  else toggleMode();
}

jump.add(new Option("Opening slide", "0"));
for (const [scope, label] of [["brother", "Brother awards"], ["message", "Post awards"], ["reply", "Reply awards"]]) {
  const group = node("optgroup");
  group.label = label;
  awards.forEach((award, index) => {
    if (award.scope === scope) group.append(new Option(award.name, index + 1));
  });
  if (group.childElementCount) jump.append(group);
}
jump.addEventListener("change", () => goTo(Number(jump.value)));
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
