(() => {
'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 760px)');
const say = text => { $('#status').textContent = text; };

/* Owner notes: visible on localhost or with ?draft, hidden with ?public */

const query = new URLSearchParams(location.search);
const isFile = location.protocol === 'file:';
const isLocal = isFile || ['localhost', '127.0.0.1'].includes(location.hostname);
document.documentElement.classList.toggle('draft', (isLocal || query.has('draft')) && !query.has('public'));

/* A value that eases toward its target and only runs while it has somewhere to go */

function follow(start, onChange, speed = 11) {
  let value = start, target = start, frame = 0, last = 0;
  const step = now => {
    const dt = Math.min(.25, (now - last) / 1000);
    last = now;
    value += (target - value) * (1 - Math.exp(-speed * dt));
    if (Math.abs(target - value) < .0008) value = target;
    frame = value === target ? 0 : requestAnimationFrame(step);
    onChange(value);
  };
  return {
    get value() { return value; },
    get target() { return target; },
    to(next) {
      target = next;
      if (calm.matches) return this.set(next);
      if (!frame && value !== target) { last = performance.now(); frame = requestAnimationFrame(step); }
    },
    set(next) {
      cancelAnimationFrame(frame);
      frame = 0;
      value = target = next;
      onChange(value);
    }
  };
}

/* Horizontal drag with a flick. A press that never travels is still a click. */

function draggable(element, { start, move, end }) {
  let id = null, from = 0, last = 0, lastTime = 0, speed = 0, moved = false;
  element.addEventListener('dragstart', event => event.preventDefault());
  element.addEventListener('pointerdown', event => {
    if (event.button) return;
    id = event.pointerId;
    from = last = event.clientX;
    lastTime = event.timeStamp;
    speed = 0;
    moved = false;
  });
  element.addEventListener('pointermove', event => {
    if (event.pointerId !== id) return;
    if (!moved) {
      if (Math.abs(event.clientX - from) < 6) return;
      moved = true;
      element.setPointerCapture(id);
      element.classList.add('dragging');
      start();
    }
    const elapsed = Math.max(1, event.timeStamp - lastTime);
    speed = speed * .6 + (event.clientX - last) / elapsed * .4;
    last = event.clientX;
    lastTime = event.timeStamp;
    move(event.clientX - from);
  });
  const finish = event => {
    if (event.pointerId !== id) return;
    id = null;
    element.classList.remove('dragging');
    if (moved) end(event.timeStamp - lastTime > 80 ? 0 : clamp(speed, -2, 2));
  };
  element.addEventListener('pointerup', finish);
  element.addEventListener('pointercancel', finish);
  element.addEventListener('click', event => {
    if (moved) { event.preventDefault(); event.stopPropagation(); moved = false; }
  }, true);
}

function addMark(host) {
  const mark = document.createElement('span');
  mark.className = 'mark';
  host.append(mark);
}

const plainClick = event => !(event.metaKey || event.ctrlKey || event.shiftKey);

/* One video plays at a time, inside its own frame */

let playing = null;

function play(host, id, at, title, button) {
  stop();
  if (isFile) { /* YouTube refuses to embed in a page opened from disk */
    window.open(`https://www.youtube.com/watch?v=${id}&t=${at}s`, '_blank', 'noopener');
    return;
  }
  const iframe = document.createElement('iframe');
  iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${location.origin}&start=${at}`;
  iframe.title = title;
  iframe.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  /* a late start sometimes never loads: after a moment, open the video from its beginning */
  let state, timer = 0;
  const listen = event => {
    if (!iframe.isConnected) return removeEventListener('message', listen);
    if (event.source !== iframe.contentWindow) return;
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    state = data.info?.playerState ?? state;
    if (state === -1 && !timer) timer = setTimeout(() => {
      if (state === -1 && +at) iframe.src = iframe.src.replace(/&start=\d+/, '');
    }, 2500);
  };
  iframe.addEventListener('load', () => iframe.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*'));
  host.append(iframe);
  addEventListener('message', listen);
  button.disabled = false;
  playing = { iframe, button };
}

function stop() {
  if (!playing) return;
  playing.iframe.remove();
  playing.button.disabled = true;
  playing = null;
}

document.addEventListener('keydown', event => { if (event.key === 'Escape') stop(); });

/* Scroll: which section is on screen, and how far each one has come in */

const sections = $$('main > section');
const bar = $('.bar');
const nav = $('nav', bar);
const mark = document.createElement('span');
mark.className = 'bar-mark';
nav.append(mark);

const about = $('.about');
const words = $$('p:not([data-todo])', about).flatMap(paragraph => {
  const parts = paragraph.textContent.split(' ').map(text => {
    const word = document.createElement('span');
    word.className = 'word';
    word.textContent = text;
    return word;
  });
  paragraph.replaceChildren(...parts.flatMap(word => [word, ' ']));
  return parts;
});
/* "Long-form" stretches wide as it arrives, "Short-form" narrows */
const headings = [[$('.long h2'), 90, 125], [$('.short h2'), 110, 75]];

const ease = value => 1 - (1 - value) ** 3;
let readTick = 0;

function readPosition() {
  readTick = 0;
  const height = innerHeight;
  const at = line => sections.findLast(section => section.getBoundingClientRect().top <= line) ?? sections[0];

  const here = at(height * .5);
  $$('a', nav).forEach(link => {
    if (link.hash !== `#${here.id}`) return link.removeAttribute('aria-current');
    link.setAttribute('aria-current', 'true');
    mark.style.transform = `translateX(${link.offsetLeft + link.offsetWidth / 2}px)`;
  });
  bar.dataset.room = scrollY < 24 ? 'open' : at(bar.offsetHeight / 2).dataset.tone ?? 'black';

  if (calm.matches) return;
  headings.forEach(([heading, from, to]) => {
    const come = clamp((height - heading.getBoundingClientRect().top) / (height * .85), 0, 1);
    heading.style.setProperty('--stretch', `${(from + (to - from) * ease(come)).toFixed(1)}%`);
  });
  const top = about.getBoundingClientRect().top;
  about.style.setProperty('--open', clamp((height * .92 - top) / (height * .8), .001, 1).toFixed(4));
}
const queueRead = () => { readTick ||= requestAnimationFrame(readPosition); };
addEventListener('scroll', queueRead, { passive: true });
addEventListener('resize', queueRead);
document.fonts.ready.then(queueRead);
readPosition();

/* Hero: the playhead splits the room, the portrait and the name, and follows the hand */

{
  const hero = $('.hero');
  const grade = $('.grade');
  const range = $('.grade-range');
  const name = $('h1', hero);
  name.setAttribute('aria-label', name.textContent);
  const letters = [...name.textContent].map(text => {
    const letter = document.createElement('span');
    letter.className = 'letter';
    letter.textContent = text;
    letter.ariaHidden = 'true';
    return letter;
  });
  name.replaceChildren(...letters);

  let width = 1, gradeLeft = 0, spots = [];
  const split = follow(calm.matches ? .5 : 1, paint, 9);
  const reach = follow(0, () => paint(split.value), 7); /* 1 while the pointer is in the room */

  function paint(value) {
    const x = value * width;
    hero.style.setProperty('--at', `${x.toFixed(1)}px`);
    grade.style.setProperty('--cut', `${clamp(x - gradeLeft, 0, grade.offsetWidth).toFixed(1)}px`);
    spots.forEach(({ left, size }, i) => {
      const far = (x - left - size / 2) / (size * .8);
      letters[i].style.setProperty('--cut', `${(x - left).toFixed(1)}px`);
      letters[i].style.setProperty('--tall', (1 + .2 * reach.value * Math.exp(-far * far)).toFixed(3));
    });
  }
  function measure() {
    width = hero.offsetWidth;
    gradeLeft = grade.offsetLeft;
    hero.style.setProperty('--foot', `${name.offsetTop + name.offsetHeight * .86}px`); /* the line ends where the name stands */
    spots = letters.map(letter => ({ left: name.offsetLeft + letter.offsetLeft, size: letter.offsetWidth }));
    paint(split.value);
  }
  new ResizeObserver(measure).observe(hero);
  document.fonts.ready.then(measure);
  measure();

  const track = event => { split.to(clamp(event.clientX / width, 0, 1)); reach.to(1); };
  const leave = () => { split.to(.5); reach.to(0); };
  hero.addEventListener('pointermove', event => { if (event.pointerType === 'mouse' || grade.contains(event.target)) track(event); });
  grade.addEventListener('pointerdown', track);
  hero.addEventListener('pointerleave', leave);
  range.addEventListener('input', () => { split.to(+range.value / 100); reach.to(1); });
  range.addEventListener('blur', leave);

  /* opening: the color comes in from the right and stops on the axis */
  if (!calm.matches) setTimeout(() => { if (split.target === 1) split.to(.5); }, 350);
}

/* Long form: the gallery and the timeline are two views of one position.
   The timeline counts in stills, the gallery in videos. */

{
  const section = $('.long');
  const gallery = $('.gallery');
  const timeline = $('.timeline');
  const strip = $('.strip');
  const button = $('.info-close', section);

  let total = 0;
  const videos = $$('.slide').map(slide => {
    const { video: id, title, type } = slide.dataset;
    slide.setAttribute('aria-label', `Play ${title}${type ? `, ${type}` : ''}`);
    const stills = slide.dataset.stills.split(' ').map(entry => {
      const [name, second] = entry.split('@');
      return { src: `img/${name}.webp`, thumb: `img/${name}-t.webp`, second: +second };
    });
    const clip = document.createElement('div');
    clip.className = 'clip';
    stills.forEach(still => {
      const thumb = new Image(224, 126);
      thumb.src = still.thumb;
      thumb.alt = '';
      clip.append(thumb);
    });
    strip.append(clip);
    addMark(slide);
    const entry = { slide, clip, id, title, stills, start: total };
    total += stills.length;
    return entry;
  });

  let unit = 1, step = 1, active = -1, shown = -1;

  const videoAt = position => videos.findLastIndex(video => position >= video.start);
  const limit = position => clamp(position, .5, total - .5);

  const slides = follow(0, value => {
    videos.forEach(({ slide }, i) => {
      const distance = i - value;
      const near = Math.min(1, Math.abs(distance));
      const turn = clamp(distance, -1, 1) * -16;
      slide.style.transform = `translate3d(${distance * step}px, 0, 0) perspective(1600px) rotateX(var(--rx, 0deg)) rotateY(calc(${turn}deg + var(--ry, 0deg))) scale(${1 - near * .16})`;
      slide.style.setProperty('--lum', 1 - near * .5);
      slide.style.visibility = Math.abs(distance) < 2.2 ? 'visible' : 'hidden';
    });
  }, 8);

  const head = follow(.5, value => {
    strip.style.transform = `translate3d(${-value * unit}px, 0, 0)`;
    update(value);
  }, 14);

  function loadStills(video) {
    video.images ??= video.stills.slice(1).map(still => {
      const image = new Image();
      image.className = 'still';
      image.alt = '';
      image.src = still.src;
      video.slide.append(image);
      return image;
    });
  }

  function update(position) {
    const index = videoAt(position);
    const video = videos[index];
    const still = clamp(Math.floor(position - video.start), 0, video.stills.length - 1);
    if (index === active && still === shown) return;
    if (index !== active) {
      active = index;
      videos.forEach((entry, i) => {
        entry.slide.classList.toggle('on', i === index);
        entry.clip.classList.toggle('on', i === index);
        entry.slide.tabIndex = i === index ? 0 : -1;
      });
    }
    stop();
    shown = still;
    if (still) loadStills(video);
    video.images?.forEach((image, i) => image.classList.toggle('show', i === still - 1));
    timeline.setAttribute('aria-valuenow', video.start + still + 1);
    timeline.setAttribute('aria-valuetext', `${video.title}, still ${still + 1} of ${video.stills.length}`);
  }

  function seek(position) {
    const next = limit(position);
    head.to(next);
    slides.to(videoAt(next));
  }
  const openVideo = index => seek(videos[clamp(index, 0, videos.length - 1)].start + .5);

  function measure() {
    unit = strip.scrollWidth / total;
    step = videos[0].slide.offsetWidth * .92 + (narrow.matches ? 10 : 20);
    slides.set(slides.target);
    head.set(head.target);
  }

  timeline.setAttribute('aria-valuemin', 1);
  timeline.setAttribute('aria-valuemax', total);
  new ResizeObserver(measure).observe(gallery);
  measure();
  new IntersectionObserver((entries, observer) => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    videos.forEach(loadStills);
    observer.disconnect();
  }, { rootMargin: '50%' }).observe(section);

  const first = videos.findIndex(({ slide }) => 'first' in slide.dataset);
  slides.set(Math.max(0, first));
  head.set(videos[Math.max(0, first)].start + .5);

  /* the open video leans toward the pointer */
  const lean = [0, 1].map(axis => follow(0, value => videos.forEach(({ slide }, i) => {
    const on = i === active;
    slide.style.setProperty(axis ? '--rx' : '--ry', `${on ? value * (axis ? -5 : 6) : 0}deg`);
  }), 9));
  const rest = () => lean.forEach(value => value.to(0));
  gallery.addEventListener('pointermove', event => {
    const slide = videos[active].slide;
    if (event.pointerType !== 'mouse' || playing || gallery.classList.contains('dragging') || !slide.contains(event.target)) return rest();
    /* measured on the gallery, which never tilts */
    const box = gallery.getBoundingClientRect();
    lean[0].to(clamp((event.clientX - box.left - box.width / 2) / slide.offsetWidth, -.42, .42));
    lean[1].to(clamp((event.clientY - box.top - box.height / 2) / slide.offsetHeight, -.4, .4));
  });
  gallery.addEventListener('pointerleave', rest);

  /* the stills swell under the pointer */
  const thumbs = $$('img', strip);
  const swell = x => {
    const left = strip.getBoundingClientRect().left;
    thumbs.forEach((thumb, i) => {
      const near = x === null ? 0 : Math.max(0, 1 - Math.abs(x - left - (i + .5) * unit) / (unit * 1.7));
      thumb.style.setProperty('--zoom', (1 + near * near * .3).toFixed(3));
      thumb.style.zIndex = Math.round(near * 10);
    });
  };
  timeline.addEventListener('pointermove', event => { if (event.pointerType === 'mouse') swell(event.clientX); });
  timeline.addEventListener('pointerleave', () => swell(null));

  let origin = 0;
  draggable(timeline, {
    start() { origin = head.value; },
    move(dx) {
      const next = limit(origin - dx / unit);
      head.set(next);
      slides.to(videoAt(next));
    },
    end(speed) { seek(head.value - speed * 160 / unit); }
  });

  draggable(gallery, {
    start() { stop(); origin = slides.value; },
    move(dx) {
      let next = origin - dx / step;
      const last = videos.length - 1;
      if (next < 0) next *= .3;
      if (next > last) next = last + (next - last) * .3;
      slides.set(next);
      const nearest = clamp(Math.round(next), 0, last);
      if (nearest !== videoAt(head.target)) head.to(videos[nearest].start + .5);
    },
    end(speed) {
      /* a short pull is enough to move on to the next video */
      const from = Math.round(origin);
      const pull = slides.value - origin - speed * 200 / step;
      const index = clamp(Math.abs(pull) > .15 ? from + Math.sign(pull) : from, 0, videos.length - 1);
      if (index === videoAt(head.target)) slides.to(index);
      else openVideo(index);
    }
  });

  [gallery, timeline].forEach(area => area.addEventListener('wheel', event => {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    seek(head.target + event.deltaX / unit);
  }, { passive: false }));

  timeline.addEventListener('click', event => {
    const box = strip.getBoundingClientRect();
    seek(Math.floor((event.clientX - box.left) / unit) + .5);
  });

  timeline.addEventListener('keydown', event => {
    const at = Math.floor(head.target) + .5;
    const keys = {
      ArrowRight: () => seek(at + 1), ArrowUp: () => seek(at + 1),
      ArrowLeft: () => seek(at - 1), ArrowDown: () => seek(at - 1),
      PageDown: () => openVideo(active + 1), PageUp: () => openVideo(active - 1),
      Home: () => seek(0), End: () => seek(total),
      Enter: toggle
    };
    if (!keys[event.key]) return;
    event.preventDefault();
    keys[event.key]();
  });

  function toggle() {
    if (playing?.button === button) return stop();
    const video = videos[active];
    head.set(head.target);
    slides.to(active);
    rest();
    play(video.slide, video.id, video.stills[shown].second, video.title, button);
  }

  videos.forEach(({ slide }, index) => slide.addEventListener('click', event => {
    if (!plainClick(event)) return;
    event.preventDefault();
    if (index === active) toggle();
    else openVideo(index);
  }));
  button.addEventListener('click', stop);

  /* the arrows go around: after the last video comes the first */
  const turn = by => openVideo((active + by + videos.length) % videos.length);
  $('.arrow-prev', gallery).addEventListener('click', () => turn(-1));
  $('.arrow-next', gallery).addEventListener('click', () => turn(1));
}

/* Short form: the moment under the pointer opens and plays. Opening another one
   pauses it and gives it its play mark back. On a phone, the one on the axis plays. */

{
  const section = $('.short');
  const row = $('.slices');
  const slices = $$('.slice');
  const soundButton = $('.info-sound', section);
  const players = new Map(); /* slice -> player, oldest first */
  let open = null, sound = false, visible = false, dwell = 0;

  const send = (player, func, args = []) =>
    player.iframe.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');

  function run(slice) {
    clearTimeout(dwell);
    stop(); /* closes a long form video, if one is open */
    let player = players.get(slice);
    if (player) {
      players.delete(slice);
      player.wanted = true;
      send(player, sound ? 'unMute' : 'mute');
      send(player, 'playVideo');
    } else {
      const { video, at, title } = slice.dataset;
      const iframe = document.createElement('iframe');
      const options = new URLSearchParams({
        autoplay: 1, mute: 1, controls: 0, playsinline: 1, rel: 0, disablekb: 1, enablejsapi: 1, start: at, origin: location.origin
      });
      iframe.src = `https://www.youtube-nocookie.com/embed/${video}?${options}`;
      iframe.title = title;
      iframe.allow = 'autoplay; encrypted-media';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      iframe.tabIndex = -1;
      player = { iframe, wanted: true };
      const current = player;
      iframe.addEventListener('load', () => current.iframe.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*'));
      slice.append(iframe);
    }
    players.set(slice, player);
    if (player.state === 2) insist(player);
    /* keep the last three ready to resume, let the rest go */
    for (const [old, { iframe }] of players) {
      if (players.size <= 3) break;
      iframe.remove();
      players.delete(old);
    }
    soundButton.disabled = false;
  }

  /* YouTube sometimes loads and ignores autoplay: ask again, and if a late start
     stays stuck, load the video from its beginning */
  function insist(player, tries = 2) {
    clearTimeout(player.retry);
    player.retry = setTimeout(() => {
      if (!player.wanted || player.state === 1) return;
      if (!tries) {
        const source = new URL(player.iframe.src);
        if (!source.searchParams.has('start')) return;
        source.searchParams.delete('start');
        player.state = undefined;
        player.iframe.src = source;
        return;
      }
      send(player, sound ? 'unMute' : 'mute');
      send(player, 'playVideo');
      insist(player, tries - 1);
    }, 700);
  }

  function pause(slice) {
    clearTimeout(dwell);
    const player = players.get(slice);
    slice?.classList.remove('running');
    soundButton.disabled = true;
    if (!player) return;
    player.wanted = false;
    send(player, 'pauseVideo');
  }

  function setSound(on) {
    sound = on;
    soundButton.textContent = on ? 'Turn sound off' : 'Turn sound on';
    const player = players.get(open);
    if (player) send(player, on ? 'unMute' : 'mute');
  }

  /* what YouTube reports back: 1 is playing, 2 paused, 0 ended */
  addEventListener('message', event => {
    if (event.origin !== 'https://www.youtube-nocookie.com') return;
    const found = [...players].find(([, { iframe }]) => iframe.contentWindow === event.source);
    if (!found) return;
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    const [slice, player] = found;
    player.length = data.info?.duration || player.length;
    if (data.info?.currentTime && player.length) slice.style.setProperty('--played', (data.info.currentTime / player.length).toFixed(4));
    const state = data.event === 'onStateChange' ? data.info : data.info?.playerState;
    if (state === undefined) return;
    if (state === 1 && !player.wanted) return send(player, 'pauseVideo');
    if (state === player.state) return;
    player.state = state;
    if (state === 1) {
      player.iframe.classList.add('seen');
      slice.classList.add('running');
      if (sound) send(player, 'unMute');
    }
    if (state === -1 && player.wanted) insist(player);
    if (state === 2) slice.classList.remove('running');
    if (state === 0 && player.wanted) {
      send(player, 'seekTo', [+slice.dataset.at, true]);
      send(player, 'playVideo');
    }
  });

  function show(slice) {
    if (slice === open) return;
    if (open) pause(open);
    open?.classList.remove('on');
    slice.classList.add('on');
    open = slice;
  }

  /* a short pause first, so sweeping across the row does not load six videos */
  function runSoon(delay) {
    clearTimeout(dwell);
    if (calm.matches || isFile || !visible || players.get(open)?.wanted) return;
    dwell = setTimeout(() => run(open), delay);
  }

  function press() {
    const { video, at } = open.dataset;
    if (isFile) return window.open(`https://www.youtube.com/watch?v=${video}&t=${at}s`, '_blank', 'noopener');
    const playingNow = players.get(open)?.wanted;
    if (playingNow && sound) return pause(open);
    setSound(true);
    if (!playingNow) run(open);
  }

  slices.forEach((slice, index) => {
    addMark(slice);
    const progress = document.createElement('span');
    progress.className = 'progress';
    slice.append(progress);
    slice.setAttribute('aria-label', `Play ${slice.dataset.title}, ${slice.dataset.type}, from ${slice.dataset.at} seconds`);
    slice.addEventListener('dragstart', event => event.preventDefault());
    slice.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse' || narrow.matches) return;
      show(slice);
      runSoon(160);
    });
    slice.addEventListener('focus', () => { if (slice.matches(':focus-visible') && !narrow.matches) { show(slice); runSoon(400); } });
    slice.addEventListener('click', event => {
      if (!plainClick(event)) return;
      event.preventDefault();
      if (narrow.matches && slice !== open) {
        slice.scrollIntoView({ inline: 'center', block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
        return;
      }
      show(slice);
      press();
    });
    slice.addEventListener('keydown', event => {
      const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!move) return;
      event.preventDefault();
      slices[clamp(index + move, 0, slices.length - 1)].focus();
    });
  });

  /* closed moments pan as the pointer crosses the row */
  row.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || narrow.matches || calm.matches) return;
    const box = row.getBoundingClientRect();
    row.style.setProperty('--shift', `${((.5 - (event.clientX - box.left) / box.width) * 110).toFixed(1)}px`);
  });
  row.addEventListener('pointerleave', () => row.style.setProperty('--shift', '0px'));

  let tick = 0;
  function readRow() {
    tick = 0;
    if (!narrow.matches) return;
    const axis = innerWidth / 2;
    const distance = slice => { const box = slice.getBoundingClientRect(); return Math.abs(box.left + box.width / 2 - axis); };
    show(slices.reduce((best, slice) => distance(slice) < distance(best) ? slice : best));
    runSoon(350);
  }
  row.addEventListener('scroll', () => { tick ||= requestAnimationFrame(readRow); }, { passive: true });
  narrow.addEventListener('change', readRow);

  /* nothing keeps playing once the row is off screen */
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!visible) pause(open);
    else if (narrow.matches || row.matches(':hover')) runSoon(350);
  }, { threshold: .6 }).observe(row);

  document.addEventListener('keydown', event => { if (event.key === 'Escape') pause(open); });
  soundButton.addEventListener('click', () => setSound(!sound));
  show(slices[narrow.matches ? 0 : 2]);
}

/* About: a pile of editing tools bursts to the sides on the way down and gathers again on the way up */

{
  const copy = $('.about-copy');
  const layer = document.createElement('div');
  layer.className = 'burst';
  layer.ariaHidden = 'true';
  copy.before(layer);

  const solid = d => `<path class="solid" d="${d}"/>`;
  const line = d => `<path d="${d}"/>`;
  const dot = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
  const tools = {
    scissors: dot(11, 12, 6) + dot(11, 36, 6) + line('M16 15.500 42 36M16 32.500 42 12'),
    needle: line('M16 5h16v11l-8 8-8-8zM24 24v20'),
    blade: line('M5 14h38v20H5zM12 24h5M31 24h5') + dot(24, 24, 3.5),
    cursor: solid('M13 6l25 19-12 2-6 11z'),
    pen: line('M24 4l11 20-6 13H19l-6-13zM24 4v18M18 43h12') + dot(24, 25, 3),
    curve: line('M9 39C9 12 39 36 39 9M9 39V17M39 9v22') + dot(9, 14, 3) + dot(39, 34, 3),
    key: solid('M24 11l13 13-13 13-13-13z'),
    play: solid('M14 8l26 16-26 16z'),
    pause: line('M17 10v28M31 10v28'),
    wave: line('M5 20v8M13 12v24M21 17v14M29 6v36M37 15v18M44 21v6'),
    film: line('M5 10h38v28H5zM14 10v28M34 10v28M5 19h9M5 29h9M34 19h9M34 29h9'),
    magnet: line('M10 7v19a14 14 0 0 0 28 0V7h-9v19a5 5 0 0 1-10 0V7zM10 15h9M29 15h9'),
    type: line('M10 15V8h28v7M24 8v32M18 40h12'),
    crop: line('M14 4v30h30M4 14h30v30'),
    sound: line('M7 19v10h8l10 9V10l-10 9zM32 18a8 8 0 0 1 0 12M37 12a16 16 0 0 1 0 24'),
    range: line('M18 8h-8v32h8M30 8h8v32h-8')
  };
  /* name, size, turn in degrees. Even ones fly left, odd ones right. */
  const pieces = [
    ['scissors', 92, -24], ['needle', 84, 16], ['key', 30, 40], ['film', 74, 12], ['wave', 70, -8], ['cursor', 46, -14],
    ['blade', 78, 22], ['magnet', 80, 28], ['play', 40, -18], ['key', 26, -30], ['curve', 82, 10], ['scissors', 66, 200],
    ['type', 44, -12], ['pen', 78, 24], ['needle', 52, -20], ['play', 30, 34], ['sound', 60, 14], ['crop', 60, -16],
    ['key', 22, 20], ['range', 46, 12], ['cursor', 34, 26], ['blade', 52, -28], ['pause', 34, -10], ['key', 34, 60]
  ].map(([name, size, turn], i) => {
    const box = document.createElement('span');
    box.className = 'piece';
    box.style.width = `${size}px`;
    box.innerHTML = `<svg viewBox="0 0 48 48" style="stroke-width:${(2.2 * 48 / size).toFixed(2)}">${tools[name]}</svg>`;
    layer.append(box);
    const noise = seed => { const n = Math.sin((i + 1) * seed) * 43758.5; return n - Math.floor(n); };
    return { box, size, turn, side: i % 2 ? 1 : -1, slot: i >> 1, noise, x: 0, y: 0 };
  });

  /* where each one lands: clear of the text, beside it on wide screens, above and below it on phones */
  let middle = 0;
  function place() {
    const width = layer.offsetWidth, height = layer.offsetHeight;
    const top = $('.bar').offsetHeight;
    const half = copy.offsetWidth / 2 + 30;
    const beside = width / 2 - half;
    middle = height / 2;
    pieces.forEach(piece => {
      const { side, slot, noise, box } = piece;
      const tall = beside < 110;
      box.hidden = tall && slot > 6;
      piece.fit = tall ? (width > 600 ? .85 : .52) : clamp(beside / 330, .6, 1.15);
      const reach = piece.size * piece.fit / 2;
      if (tall) {
        const free = middle - copy.offsetHeight / 2 - (side < 0 ? top : 0);
        piece.x = (slot / 6 - .5) * (width - 56);
        piece.y = side * (copy.offsetHeight / 2 + free * (slot % 2 ? .72 : .3));
      } else {
        const row = slot >> 1, outer = slot % 2;
        piece.x = side * (half + clamp(beside * (outer ? .76 : .3) + (noise(12.9) - .5) * beside * .22, reach, beside - reach - 8));
        piece.y = top - middle + (height - top) * ((row + (outer ? .72 : .3) + (noise(78.2) - .5) * .2) / 6);
      }
    });
  }

  function paint(value) {
    const burst = clamp(value, 0, 1);
    const after = Math.max(0, value - 1);
    const squeeze = Math.sin(Math.min(1, burst / .16) * Math.PI) * .22; /* it draws in before it goes */
    pieces.forEach(({ box, x, y, turn, fit, noise }) => {
      const go = clamp((burst - .1 - noise(3.7) * .12) / .72, 0, 1);
      const out = 1 - (1 - go) ** 3;
      const far = out + after * (.25 + noise(5.1) * .5);
      const pile = (1 - out) * (1 - squeeze);
      const px = (noise(9.4) - .5) * 110 * pile + x * far;
      const py = (noise(4.3) - .5) * 110 * pile + y * far;
      const spin = turn + (noise(6.6) - .5) * 520 * (1 - out) + after * turn;
      box.style.transform = `translate(-50%, -50%) translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) rotate(${spin.toFixed(1)}deg) scale(${(fit * (.62 + .38 * out - squeeze * .5)).toFixed(3)})`;
    });
    copy.style.opacity = clamp((burst - .2) / .22, 0, 1).toFixed(3);
    copy.style.scale = (.94 + .06 * clamp((burst - .2) / .4, 0, 1)).toFixed(4);
    const read = clamp((burst - .35) / .55, 0, 1) * (words.length + 6);
    words.forEach((word, i) => word.style.setProperty('--lit', clamp((read - i) / 6, .3, 1).toFixed(2)));
  }

  const burst = follow(calm.matches ? 1 : 0, paint, 10);
  about.classList.toggle('scrub', !calm.matches);
  const read = () => {
    if (calm.matches) return;
    const box = about.getBoundingClientRect();
    burst.to(clamp(-box.top / (innerHeight * .75), 0, 1.6));
  };
  addEventListener('scroll', read, { passive: true });
  new ResizeObserver(() => { place(); read(); paint(burst.value); }).observe(copy);
  addEventListener('resize', () => { place(); read(); paint(burst.value); });
  place();
  paint(burst.value);
  read();

  /* the pieces step aside for the pointer */
  about.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || calm.matches || burst.value < .6) return;
    const box = layer.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2, y = event.clientY - box.top - box.height / 2;
    pieces.forEach(piece => {
      const dx = piece.x - x, dy = piece.y - y, gap = Math.hypot(dx, dy) || 1;
      const push = Math.max(0, 1 - gap / 190) * 70;
      piece.box.style.translate = push ? `${(dx / gap * push).toFixed(1)}px ${(dy / gap * push).toFixed(1)}px` : '0px 0px';
    });
  });
  about.addEventListener('pointerleave', () => pieces.forEach(({ box }) => { box.style.translate = '0px 0px'; }));
}

/* Contact: a card with data-copy opens its link and leaves the address on the clipboard */

{
  const contact = $('.contact');
  const email = contact.dataset.email.trim();

  if (email) {
    const card = $('.card', contact).cloneNode(true);
    card.href = `mailto:${email}`;
    card.removeAttribute('target');
    card.dataset.copy = email;
    $('.card-name', card).textContent = 'Email';
    $('.card-value', card).textContent = email;
    $('.cards', contact).prepend(card);
    $('[data-todo]', contact)?.remove();
  }

  $$('.card').forEach(card => ['pointerenter', 'pointerleave'].forEach(type => card.addEventListener(type, event => {
    const box = card.getBoundingClientRect();
    card.style.setProperty('--x', `${event.clientX - box.left}px`);
    card.style.setProperty('--y', `${event.clientY - box.top}px`);
  })));

  $$('[data-copy]').forEach(card => {
    const name = $('.card-name', card);
    const label = name.textContent;
    let timer = 0;
    card.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(card.dataset.copy); } catch { return; }
      name.textContent = 'Copied';
      say(`${card.dataset.copy} copied`);
      clearTimeout(timer);
      timer = setTimeout(() => { name.textContent = label; }, 4000);
    });
  });
}

})();
