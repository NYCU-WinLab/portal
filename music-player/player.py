"""Plays the WinLab Music queue on the lab HomePod.

Runs on a machine on the speaker's network (wired to the lab LAN).
It follows MUSIC_URL/api/music/player (MUSIC_URL is the portal, server-sent
events) for what members asked for, fetches the audio with yt-dlp, and streams
it over AirPlay (RAOP) with pyatv. It reports what it did back to the same route.

FALLBACK_URL (optional) is a backup queue with the same route (another
portal instance the player can reach): while the portal cannot be
reached FAILOVER_AFTER times in a row, the player follows the backup instead, and goes back as soon as the portal answers.

The door (idm-display, when it runs on the same host) posts its greeting to ANNOUNCE_LISTEN.
The clip goes into the stream that is already playing: the song pauses, the
clip plays at its own volume, and the song carries on from the same frame. With
nothing playing, the clip gets a stream of its own.

A member listening in the browser has no way to reach this machine, so the
portal lists the songs their browsers wait for as "upload" in the state it
sends. The player posts each file (the same one it keeps in CACHE_DIR, fetched
first when it is not there yet) to /api/music/player/audio.

When another sender takes the HomePod (someone's phone), our stream drops. The
player waits until the HomePod is idle again and resumes where it was; if that
takes longer than TAKEN_AFTER_S, it reports "taken" and the queue pauses.
"""

import asyncio
import contextlib
import hashlib
import json
import logging
import os
import shutil
import time
import urllib.parse
from collections import deque
from pathlib import Path

import aiohttp
import pyatv
import pyatv.protocols.raop as raop
import pyatv.protocols.raop.protocols as raop_protocols
import pyatv.protocols.raop.stream_client as raop_stream
from aiohttp import web
from pyatv.const import DeviceState
from pyatv.interface import DeviceListener, MediaMetadata
from pyatv.protocols.raop.audio_source import AudioSource
from pyatv.support import shield

MUSIC_URL = os.environ["MUSIC_URL"].rstrip("/")
FALLBACK_URL = os.environ.get("FALLBACK_URL", "").rstrip("/")
PLAYER_TOKEN = os.environ["PLAYER_TOKEN"]
HOMEPOD_HOST = os.environ.get("HOMEPOD_HOST", "")
HOMEPOD_NAME = os.environ.get("HOMEPOD_NAME", "車庫")
CACHE_DIR = Path(os.environ.get("CACHE_DIR", "/var/cache/winlab-music"))
CACHE_MAX_BYTES = int(os.environ.get("CACHE_MAX_MB", "2048")) * 1024 * 1024
YT_DLP = os.environ.get("YT_DLP", "yt-dlp")
ANNOUNCE_LISTEN = os.environ.get("ANNOUNCE_LISTEN", "127.0.0.1:8791")
KNOB_HOLD_S = 2.0  # after a knob turn, the server's volume waits this long (it catches up)

# How far ahead of its time each packet goes out: what the HomePod holds, and so
# how long a new song or a new position takes to be heard. pyatv's own 1.5 s is
# the old AirPlay default; a HomePod mini plays cleanly well below 0.5 s, which
# leaves room to send a lost packet again.
LATENCY_S = float(os.environ.get("LATENCY_S", "0.5"))
# When the room hears what we hand out now: the latency and a little for the
# HomePod itself, inside the silence before a door clip (ANNOUNCE_GAP_S).
BUFFER_S = LATENCY_S + 0.15
REPORT_EVERY_S = 10
TAKEN_AFTER_S = 90
DOWNLOAD_TIMEOUT_S = 120
UPLOAD_TIMEOUT_S = 120  # a song's file to the portal, for a member's browser
FAILOVER_AFTER = 5  # failed connections to the portal, 3 seconds apart
PROBE_EVERY_S = 30  # how often the player asks the portal while on the backup
ANNOUNCE_MAX_BYTES = 8 * 1024 * 1024
ANNOUNCE_GAP_S = 0.3  # silence on each side of a door clip, so the song does not cut straight into it

# What every source is decoded to: the format a HomePod takes over RAOP, samples
# big-endian (pyatv byteswaps its own sources; a Mixer hands frames over as they are).
RATE, CHANNELS, WIDTH = 44100, 2, 2
FRAME = CHANNELS * WIDTH

log = logging.getLogger("music-player")

# Bilibili answers anything but its own page with 412 unless the request is
# signed the way the page signs it (WBI); yt-dlp cannot read it either, so the
# player asks the API for the audio address itself.
BILIBILI_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    "Referer": "https://www.bilibili.com/",
}
BILIBILI_MIXIN = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
    33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
    26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
    20, 34, 44, 52,
]


def page_url(video_id):
    """The page yt-dlp reads for an id: a YouTube id as is, twitch:<channel>
    for a live channel. (Bilibili and uploaded clips do not go through yt-dlp.)"""
    if video_id.startswith("twitch:"):
        return f"https://www.twitch.tv/{video_id.split(':', 1)[1]}"
    return f"https://www.youtube.com/watch?v={video_id}"


def cache_name(video_id):
    """A file name for an id: a YouTube id as is, others without the colon."""
    return video_id.replace(":", "_")


class Api:
    def __init__(self, session):
        self.session = session
        self.headers = {"authorization": f"Bearer {PLAYER_TOKEN}"}
        # The server followed now: the portal, or FALLBACK_URL while it is down.
        self.base = MUSIC_URL
        self.reports = asyncio.Queue()

    async def states(self, base):
        """Each player state the server sends, the current one first."""
        async with self.session.get(
            f"{base}/api/music/player",
            headers={**self.headers, "accept": "text/event-stream"},
            # The portal pings every 25 seconds; a minute of silence is a dead link.
            # A server that does not answer at all fails in 10 seconds, not the OS minutes.
            timeout=aiohttp.ClientTimeout(total=None, sock_connect=10, sock_read=60),
        ) as response:
            response.raise_for_status()
            data = []
            async for raw in response.content:
                line = raw.decode().rstrip("\r\n")
                if line.startswith("data:"):
                    data.append(line[5:].lstrip())
                elif not line and data:
                    yield json.loads("\n".join(data))
                    data = []

    def report(self, item_id, event, position=None, error=None):
        """Tells the server followed now what happened. It returns at once, so the
        sound never waits for the portal; reports arrive in the order made."""
        self.reports.put_nowait((self.base, item_id, event, position, error))

    async def send_reports(self):
        while True:
            await self._report(*await self.reports.get())

    async def _report(self, base, item_id, event, position, error):
        body = {"itemId": item_id, "event": event}
        if position is not None:
            body["positionS"] = round(max(0.0, position), 1)
        if error:
            body["error"] = error[:1000]
        try:
            async with self.session.post(
                f"{base}/api/music/player",
                json=body,
                headers=self.headers,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as response:
                if response.status >= 300:
                    log.warning("report %s: HTTP %s", event, response.status)
        except Exception as e:  # noqa: BLE001  the next report catches up
            log.warning("report %s: %s", event, e)

    async def send_audio(self, video_id, path):
        """Posts a song's file for the browsers that wait for it."""
        with path.open("rb") as file:
            async with self.session.post(
                f"{self.base}/api/music/player/audio",
                params={"videoId": video_id, "ext": path.suffix.lstrip(".")},
                data=file,
                headers=self.headers,
                timeout=aiohttp.ClientTimeout(total=UPLOAD_TIMEOUT_S),
            ) as response:
                response.raise_for_status()

    async def audio_failed(self, video_id, error):
        """Tells the browsers that wait for a song that none is coming; False
        when the portal could not be told."""
        try:
            async with self.session.post(
                f"{self.base}/api/music/player/audio",
                params={"videoId": video_id, "error": error[:200]},
                headers=self.headers,
                timeout=aiohttp.ClientTimeout(total=10),
            ) as response:
                if response.status >= 300:
                    log.warning("audio failed %s: HTTP %s", video_id, response.status)
                    return False
        except Exception as e:  # noqa: BLE001  the portal's own timer ends the wait
            log.warning("audio failed %s: %s", video_id, e)
            return False
        return True

    async def answers(self, base):
        """Returns once base sends a player state; asks every PROBE_EVERY_S."""
        while True:
            await asyncio.sleep(PROBE_EVERY_S)
            try:
                async with asyncio.timeout(10):
                    async with contextlib.aclosing(self.states(base)) as states:
                        async for _ in states:
                            return
            except Exception:  # noqa: BLE001  still down; ask again later
                pass


_fetching = {}


async def fetch(video_id):
    """The audio file of a video, downloaded once into CACHE_DIR. Callers that
    ask for the same video while it downloads share the one download, and one
    that is cancelled (a song skipped) leaves it running for the others."""
    task = _fetching.get(video_id)
    if task is None:
        task = asyncio.ensure_future(_fetch(video_id))
        _fetching[video_id] = task

        def done(finished):
            _fetching.pop(video_id, None)
            if not finished.cancelled():
                finished.exception()  # whoever awaited it has the error

        task.add_done_callback(done)
    return await asyncio.shield(task)


async def _fetch(video_id):
    name = cache_name(video_id)
    for path in CACHE_DIR.glob(f"{name}.*"):
        if path.suffix not in (".part", ".ytdl"):
            path.touch()
            return path
    if video_id.startswith("clip:"):
        try:
            path = await asyncio.wait_for(fetch_clip(video_id, name), DOWNLOAD_TIMEOUT_S)
        except asyncio.TimeoutError:
            raise RuntimeError("下載逾時")
        finally:
            for part in CACHE_DIR.glob(f"{name}.*.part"):
                part.unlink(missing_ok=True)
        trim_cache()
        return path
    if video_id.startswith("bilibili:"):
        try:
            path = await asyncio.wait_for(fetch_bilibili(video_id, name), DOWNLOAD_TIMEOUT_S)
        except asyncio.TimeoutError:
            raise RuntimeError("下載逾時")
        finally:
            (CACHE_DIR / f"{name}.m4a.part").unlink(missing_ok=True)
        trim_cache()
        return path
    process = await asyncio.create_subprocess_exec(
        YT_DLP, "--quiet", "--no-warnings", "--no-playlist",
        "-f", "bestaudio/best",
        "-o", str(CACHE_DIR / f"{name}.%(ext)s"),
        "--print", "after_move:filepath",
        page_url(video_id),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(process.communicate(), DOWNLOAD_TIMEOUT_S)
    except asyncio.TimeoutError:
        process.kill()
        for part in CACHE_DIR.glob(f"{name}.*.part"):
            part.unlink(missing_ok=True)
        raise RuntimeError("下載逾時")
    if process.returncode != 0:
        raise RuntimeError(err.decode(errors="replace").strip().splitlines()[-1:][0] if err else "下載失敗")
    path = Path(out.decode().strip().splitlines()[-1])
    trim_cache()
    return path


# What the portal keeps an uploaded clip as, by its media type.
CLIP_EXTENSIONS = {
    "audio/mpeg": "mp3", "audio/mp4": "m4a", "video/mp4": "mp4", "audio/webm": "webm",
    "video/webm": "webm", "audio/ogg": "ogg", "audio/wav": "wav", "audio/aac": "aac",
    "audio/flac": "flac",
}


async def fetch_clip(video_id, name):
    """Downloads a clip a member uploaded (clip:<id>) from the portal, which
    keeps it; only the portal has it, not the backup server."""
    url = f"{MUSIC_URL}/api/music/player/clip/{video_id.split(':', 1)[1]}"
    headers = {"authorization": f"Bearer {PLAYER_TOKEN}"}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=DOWNLOAD_TIMEOUT_S)) as session:
        async with session.get(url, headers=headers) as response:
            if response.status == 404:
                raise RuntimeError("這個檔案已經刪除")
            response.raise_for_status()
            ext = CLIP_EXTENSIONS.get(response.content_type)
            if not ext:
                raise RuntimeError(f"不認得的檔案類型 {response.content_type}")
            part_path = CACHE_DIR / f"{name}.{ext}.part"
            with part_path.open("wb") as out:
                async for chunk in response.content.iter_chunked(1 << 16):
                    out.write(chunk)
    path = CACHE_DIR / f"{name}.{ext}"
    part_path.rename(path)
    return path


async def fetch_bilibili(video_id, name):
    """Downloads a Bilibili video's best audio (part n for an id ending _p<n>)
    to CACHE_DIR/<name>.m4a."""
    bvid, _, part = video_id.split(":", 1)[1].partition("_p")
    async with aiohttp.ClientSession(headers=BILIBILI_HEADERS, timeout=aiohttp.ClientTimeout(total=DOWNLOAD_TIMEOUT_S)) as session:
        async def read(path, query, signed=True):
            if signed:
                query = dict(query, wts=str(int(time.time())))
                text = urllib.parse.urlencode(sorted(query.items()))
                query["w_rid"] = hashlib.md5((text + salt).encode()).hexdigest()
            async with session.get(f"https://api.bilibili.com{path}", params=query) as response:
                response.raise_for_status()
                body = await response.json(content_type=None)
            if signed and body.get("code") != 0:
                raise RuntimeError(f"Bilibili: {body.get('message') or body.get('code')}")
            return body["data"]

        salt = ""
        keys = (await read("/x/web-interface/nav", {}, signed=False))["wbi_img"]
        raw = "".join(Path(urllib.parse.urlparse(keys[k]).path).stem for k in ("img_url", "sub_url"))
        salt = "".join(raw[i] for i in BILIBILI_MIXIN)[:32]
        view = await read("/x/web-interface/wbi/view", {"bvid": bvid})
        page = next((p for p in view["pages"] if p["page"] == int(part or 1)), None)
        if not page:
            raise RuntimeError("這部影片沒有這一 P")
        play = await read("/x/player/wbi/playurl", {"bvid": bvid, "cid": str(page["cid"]), "fnval": "16"})
        audio = max((play.get("dash") or {}).get("audio") or [], key=lambda a: a["bandwidth"], default=None)
        if not audio:
            raise RuntimeError("Bilibili 沒有給音訊")
        # The CDN answers 567 without a Range header; a mirror may fail on its own.
        part_path = CACHE_DIR / f"{name}.m4a.part"
        error = None
        for url in [audio["baseUrl"], *(audio.get("backupUrl") or [])]:
            try:
                async with session.get(url, headers={"Range": "bytes=0-"}) as response:
                    response.raise_for_status()
                    with part_path.open("wb") as out:
                        async for chunk in response.content.iter_chunked(1 << 16):
                            out.write(chunk)
                break
            except aiohttp.ClientError as e:
                error = e
        else:
            raise RuntimeError(f"Bilibili 音訊下載失敗：{error}")
        path = CACHE_DIR / f"{name}.m4a"
        part_path.rename(path)
        return path


async def live_url(video_id):
    """The address of a live stream's audio right now. A live stream has no
    end to download to, so it plays straight from the source, from the live edge."""
    process = await asyncio.create_subprocess_exec(
        YT_DLP, "--quiet", "--no-warnings", "--no-playlist",
        "-f", "bestaudio/best", "-g",
        page_url(video_id),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(process.communicate(), 60)
    except asyncio.TimeoutError:
        process.kill()
        raise RuntimeError("讀取直播逾時")
    lines = out.decode().strip().splitlines()
    if process.returncode != 0 or not lines:
        raise RuntimeError(err.decode(errors="replace").strip().splitlines()[-1:][0] if err.strip() else "讀不到直播")
    return lines[0]


def trim_cache():
    files = sorted(
        (p for p in CACHE_DIR.iterdir() if p.is_file()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    total = 0
    for path in files:
        total += path.stat().st_size
        if total > CACHE_MAX_BYTES:
            path.unlink(missing_ok=True)


class Clip:
    """A door clip, decoded, and when the room has heard it."""

    def __init__(self, pcm, volume):
        gap = bytes(int(ANNOUNCE_GAP_S * RATE) * FRAME)
        self.pcm = gap + pcm + gap
        self.pos = 0
        self.volume = volume
        self.heard = asyncio.get_running_loop().create_future()

    def fail(self, error):
        if not self.heard.done():
            self.heard.set_exception(error)


async def decode(data):
    """Any audio file's bytes as raw PCM in the stream format."""
    process = await asyncio.create_subprocess_exec(
        "ffmpeg", "-v", "error", "-i", "pipe:0",
        "-f", "s16be", "-ac", str(CHANNELS), "-ar", str(RATE), "pipe:1",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    out, err = await asyncio.wait_for(process.communicate(data), 30)
    if process.returncode != 0 or not out:
        raise RuntimeError(err.decode(errors="replace").strip()[-300:] or "decode failed")
    return out[: len(out) // FRAME * FRAME]


class Mixer(AudioSource):
    """The one source a stream plays: door clips first, the song in between.

    pyatv pulls frames as fast as the HomePod plays them, so while a clip is
    being pulled, the song's ffmpeg simply waits on its pipe. The HomePod plays
    about BUFFER_S behind what we hand out; volume changes wait that long too,
    so they land with the sound they belong to."""

    def __init__(self, homepod, source=None, volume=None):
        self.homepod = homepod
        self.source = source  # ffmpeg input arguments of the song, None for clips alone
        self.ffmpeg = None
        self.song_frames = 0
        self.song_over = source is None
        self.clips = deque()
        self.clip = None
        self.volume = volume  # what the song plays at; clips return to it
        self.hold = None  # the clip whose volume the song waits out, in silence
        self.finished = False
        self.tasks = set()

    async def start(self):
        if self.source:
            self.ffmpeg = await asyncio.create_subprocess_exec(
                "ffmpeg", "-v", "error", *self.source,
                "-vn", "-f", "s16be", "-ac", str(CHANNELS), "-ar", str(RATE), "pipe:1",
                stdout=asyncio.subprocess.PIPE,
            )

    def add(self, clip):
        """Queues a clip; False once the stream has run out and cannot take it."""
        if self.finished:
            return False
        self.clips.append(clip)
        return True

    def later(self, coroutine):
        task = asyncio.get_running_loop().create_task(coroutine)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def heard(self, clip, volume):
        await asyncio.sleep(BUFFER_S)
        if volume is not None:
            await self.set_volume(volume)
        if not clip.heard.done():
            clip.heard.set_result(None)

    async def set_volume(self, level):
        try:
            await self.homepod.volume(level)
        except Exception as e:  # noqa: BLE001  the clip still plays, only louder or softer
            log.warning("volume %s: %s", level, e)

    async def readframes(self, nframes):
        size = nframes * FRAME
        if self.clip is None and self.clips:
            self.clip = self.clips.popleft()
            if self.clip.volume is not None:
                self.later(self.delayed_volume(self.clip.volume))
        if self.clip is not None:
            clip = self.clip
            data = clip.pcm[clip.pos : clip.pos + size]
            clip.pos += len(data)
            if clip.pos >= len(clip.pcm):
                self.clip = None
                if self.clips or self.volume is None or self.song_over:
                    # The next clip, if any, sets its own volume.
                    self.later(self.heard(clip, None))
                else:
                    self.hold = clip
                    self.later(self.restore(clip))
            return data + bytes(size - len(data))
        if self.hold is not None:
            return bytes(size)
        if not self.song_over:
            data = b""
            try:
                data = await self.ffmpeg.stdout.readexactly(size)
            except asyncio.IncompleteReadError as e:
                data = e.partial[: len(e.partial) // FRAME * FRAME]
                self.song_over = True
            self.song_frames += len(data) // FRAME
            if data:
                return data
        self.finished = True
        return AudioSource.NO_FRAMES

    async def restore(self, clip):
        """Gives the song its volume back before any of it plays: silence until
        the HomePod confirms, so the song never plays at the clip's level."""
        try:
            await asyncio.sleep(BUFFER_S)
            # A clip that came in meanwhile keeps its own volume.
            if self.clip is None and not self.clips:
                await self.set_volume(self.volume)
        finally:
            if not clip.heard.done():
                clip.heard.set_result(None)
            if self.hold is clip:
                self.hold = None

    async def delayed_volume(self, level):
        await asyncio.sleep(BUFFER_S)
        await self.set_volume(level)

    def song_position(self, offset):
        return offset + max(0.0, self.song_frames / RATE - BUFFER_S)

    async def close(self):
        self.finished = True
        error = RuntimeError("stream ended before the clip played")
        if self.clip:
            self.clip.fail(error)
        for clip in self.clips:
            clip.fail(error)
        self.clips.clear()
        if self.ffmpeg and self.ffmpeg.returncode is None:
            self.ffmpeg.kill()
            # Not wait(): it never returns while unread audio sits in the pipe.
            await self.ffmpeg.communicate()

    async def get_metadata(self):
        return MediaMetadata()

    @property
    def sample_rate(self):
        return RATE

    @property
    def channels(self):
        return CHANNELS

    @property
    def sample_size(self):
        return WIDTH

    @property
    def duration(self):
        return 0


_open_source = raop.open_source


async def open_source(source, sample_rate, channels, sample_size):
    # stream_file only knows files and URLs; a Mixer is already a source.
    if isinstance(source, Mixer):
        if (sample_rate, channels, sample_size) != (RATE, CHANNELS, WIDTH):
            raise RuntimeError(f"HomePod wants {sample_rate} Hz x{channels} {sample_size * 8} bit")
        await source.start()
        return source
    return await _open_source(source, sample_rate, channels, sample_size)


raop.open_source = open_source


_reset = raop_protocols.StreamContext.reset


def reset(context):
    # pyatv sets its latency here, right before each stream.
    _reset(context)
    context.latency = int(LATENCY_S * context.sample_rate)


raop_protocols.StreamContext.reset = reset

_retransmit = raop_stream.ControlClient._retransmit_lost_packets
lost_packets = 0  # packets the HomePod asked for again, since the start


def retransmit(client, request, addr):
    global lost_packets
    lost_packets += request.lost_packets
    _retransmit(client, request, addr)


raop_stream.ControlClient._retransmit_lost_packets = retransmit


class Forget(DeviceListener):
    """Forgets a connection once pyatv reports it lost or closed."""

    def __init__(self, homepod, atv):
        self.homepod, self.atv = homepod, atv

    def connection_lost(self, exception):
        log.info("HomePod connection lost: %s", exception)
        self.homepod.forget(self.atv)

    def connection_closed(self):
        self.homepod.forget(self.atv)


class HomePod:
    """One pyatv connection, made again whenever it drops."""

    def __init__(self):
        self.atv = None
        self.listener = None
        self.host = HOMEPOD_HOST

    def forget(self, atv):
        if self.atv is atv:
            self.atv = None

    async def connect(self):
        # pyatv closes a connection on its own at times (the HomePod hangs up); a closed one
        # raises "audio is blocked" on every call, so it never counts as connected.
        if self.atv is not None and shield.is_blocking(self.atv):
            log.info("HomePod connection was closed, connecting again")
            self.atv = None
        if self.atv is not None:
            return self.atv
        loop = asyncio.get_running_loop()
        confs = []
        if self.host:
            confs = await pyatv.scan(loop, hosts=[self.host], timeout=4)
        if not confs or confs[0].name != HOMEPOD_NAME:
            confs = [c for c in await pyatv.scan(loop, timeout=6) if c.name == HOMEPOD_NAME]
            if not confs:
                raise RuntimeError(f"HomePod {HOMEPOD_NAME} not found")
            self.host = str(confs[0].address)
        self.atv = await pyatv.connect(confs[0], loop)
        # pyatv holds a listener weakly, so the HomePod keeps it.
        self.listener = Forget(self, self.atv)
        self.atv.listener = self.listener
        return self.atv

    def drop(self):
        if self.atv is not None:
            self.atv.close()
            self.atv = None

    async def idle(self):
        """Whether nothing else is playing on it, read on a fresh connection."""
        self.drop()
        atv = await self.connect()
        playing = await atv.metadata.playing()
        return playing.device_state in (DeviceState.Idle, DeviceState.Stopped, DeviceState.Paused)

    async def volume(self, level):
        atv = await self.connect()
        if abs(float(atv.audio.volume) - level) >= 1:
            await atv.audio.set_volume(level)


class Player:
    def __init__(self, api):
        self.api = api
        self.homepod = HomePod()
        self.want = None  # the latest state from the server
        self.changed = asyncio.Event()
        self.task = None  # the running play() task
        self.playing = None  # item id of the running task
        self.offset = 0.0  # where the song started in the running stream
        self.mixer = None  # the running stream's source, song or clips alone
        self.airplay = asyncio.Lock()  # one stream to the HomePod at a time
        self.state = "idle"
        self.knob_volume = None  # the level the knob asked for last
        self.knob_at = 0.0  # when; the server's volume waits KNOB_HOLD_S behind it
        self.knob_task = None
        self.uploads = {}  # video id -> the task posting its file, while the portal lists it

    def position(self):
        if self.state != "playing" or self.mixer is None:
            return self.offset
        return self.mixer.song_position(self.offset)

    async def follow_from(self, base):
        """Follows one server until its stream ends; True if it sent a state."""
        got = False
        version = None
        try:
            async for state in self.api.states(base):
                got = True
                self.serve_uploads(state.pop("upload", []))
                # A change to the songs browsers wait for alone is not news for
                # the playback below.
                if state["version"] == version:
                    continue
                version = state["version"]
                self.want = state
                self.changed.set()
        except Exception as e:  # noqa: BLE001
            log.warning("follow %s: %s", base, e)
        return got

    def serve_uploads(self, video_ids):
        """Starts posting each song the portal lists that is not on its way
        yet. An id stays here while it is listed, so a song is posted once;
        it is forgotten when the portal stops listing it."""
        for video_id in [v for v, task in self.uploads.items() if task.done() and v not in video_ids]:
            del self.uploads[video_id]
        for video_id in video_ids:
            if video_id not in self.uploads:
                self.uploads[video_id] = asyncio.create_task(self.upload(video_id))

    async def upload(self, video_id):
        try:
            path = await fetch(video_id)
            await self.api.send_audio(video_id, path)
            log.info("posted %s (%d bytes)", video_id, path.stat().st_size)
        except Exception as e:  # noqa: BLE001
            message = str(e) or type(e).__name__
            log.warning("upload %s: %s", video_id, message)
            if not await self.api.audio_failed(video_id, message):
                # The portal still lists the song, so the next state tries it again.
                self.uploads.pop(video_id, None)

    async def switch(self, base):
        """Follows another server. The old server's song stops first, so none of
        its reports (taken would pause the queue) reach the new server."""
        await self.stop()
        self.offset = 0.0
        self.playing = None
        self.state = "idle"
        # What the old server asked for no longer holds; run() waits for the new one.
        self.want = None
        # Songs posted to the old server were not posted to this one.
        self.uploads.clear()
        self.api.base = base
        log.warning("following %s", base)

    async def follow(self):
        failures = 0
        probe = None  # asks the portal while the player follows the backup
        while True:
            base = self.api.base
            if base != MUSIC_URL and probe is None:
                probe = asyncio.create_task(self.api.answers(MUSIC_URL))
            stream = asyncio.create_task(self.follow_from(base))
            done, _ = await asyncio.wait(
                {stream, probe} - {None}, return_when=asyncio.FIRST_COMPLETED
            )
            if probe in done:
                probe = None
                stream.cancel()
                await asyncio.gather(stream, return_exceptions=True)
                await self.switch(MUSIC_URL)
                continue
            if base == MUSIC_URL:
                failures = 0 if stream.result() else failures + 1
                if FALLBACK_URL and failures >= FAILOVER_AFTER:
                    failures = 0
                    await self.switch(FALLBACK_URL)
                    continue
            await asyncio.sleep(3)

    async def heartbeat(self):
        while True:
            await asyncio.sleep(REPORT_EVERY_S)
            # With the portal slow, one report on its way is enough.
            if self.api.reports.empty():
                self.api.report(self.playing, self.state, self.position())

    async def prefetch(self, video_ids):
        for video_id in video_ids:
            try:
                await fetch(video_id)
            except Exception as e:  # noqa: BLE001  it is fetched again when its turn comes
                log.info("prefetch %s: %s", video_id, e)

    async def stop(self):
        if self.task and not self.task.done():
            self.task.cancel()
            try:
                await self.task
            except BaseException:  # noqa: BLE001
                pass
        self.task = None

    async def run(self):
        asyncio.create_task(self.api.send_reports())
        asyncio.create_task(self.follow())
        asyncio.create_task(self.heartbeat())
        prefetching = None
        while True:
            await self.changed.wait()
            self.changed.clear()
            want = self.want
            if want is None:
                continue
            current = want["current"]
            if want["paused"] or current is None:
                if self.task:
                    self.offset = self.position()
                    await self.stop()
                self.state = "idle"
                # Only a song this player played has a position to keep; a fresh start knows none.
                mine = current and self.playing == current["itemId"]
                self.api.report(current and current["itemId"], "idle", self.offset if mine else None)
                self.playing = None
                continue
            # The knob sets the HomePod at once and tells the server after; a state sent
            # before that would turn the volume back while the knob still turns.
            if time.monotonic() - self.knob_at >= KNOB_HOLD_S:
                try:
                    await self.apply_volume(want["volume"])
                except Exception as e:  # noqa: BLE001
                    log.warning("volume: %s", e)
                    self.homepod.drop()
            # A switch or a newer state during the awaits above: start nothing old.
            if self.want is not want:
                continue
            if self.playing != current["itemId"] or not self.task or self.task.done():
                await self.stop()
                self.playing = current["itemId"]
                self.task = asyncio.create_task(self.play(current, want["volume"]))
            if want["upcoming"] and (prefetching is None or prefetching.done()):
                prefetching = asyncio.create_task(self.prefetch(want["upcoming"]))

    async def apply_volume(self, level):
        if self.mixer and self.mixer.clip is not None:
            self.mixer.volume = level  # set when the door clip ends
            return
        await self.homepod.volume(level)
        if self.mixer:
            self.mixer.volume = level

    def knob(self, level):
        """The lab knob's volume, straight to the HomePod: one set at a time,
        the latest level wins, so a fast turn never queues up stale ones."""
        self.knob_volume, self.knob_at = level, time.monotonic()
        if self.knob_task is None or self.knob_task.done():
            self.knob_task = asyncio.get_running_loop().create_task(self.follow_knob())

    async def follow_knob(self):
        done = None
        while self.knob_volume != done:
            done = self.knob_volume
            try:
                await self.apply_volume(done)
            except Exception as e:  # noqa: BLE001  the server's volume comes after anyway
                log.warning("knob volume %s: %s", done, e)
                return

    async def play(self, item, volume):
        item_id, offset = item["itemId"], float(item["startAtS"] or 0)
        # A song has a length; a live stream (a radio channel) has none.
        live = not item.get("durationS")
        self.state, self.offset = "loading", offset
        self.api.report(item_id, "loading", offset)
        path = None
        while True:
            try:
                if live:
                    source = ["-i", await live_url(item["videoId"])]
                else:
                    path = path or await fetch(item["videoId"])
                    source = ["-protocol_whitelist", "file", "-ss", f"{offset:.1f}", "-i", str(path)]
            except Exception as e:  # noqa: BLE001
                log.warning("fetch %s: %s", item["videoId"], e)
                self.state = "idle"
                self.api.report(item_id, "failed", offset, str(e) or type(e).__name__)
                return
            ended, offset = await self.stream(item, source, offset, volume)
            if ended:
                self.state = "idle"
                self.api.report(item_id, "ended", offset)
                return
            # Someone else took the HomePod: wait for it to go quiet.
            self.state, self.offset = "waiting", offset
            self.api.report(item_id, "waiting", offset)
            since = time.monotonic()
            quiet = 0
            while quiet < 2:
                await asyncio.sleep(1.5)
                try:
                    quiet = quiet + 1 if await self.homepod.idle() else 0
                except Exception as e:  # noqa: BLE001
                    log.info("idle check: %s", e)
                    self.homepod.drop()
                    quiet = 0
                if time.monotonic() - since > TAKEN_AFTER_S:
                    self.state = "idle"
                    self.api.report(item_id, "taken", offset)
                    return
            offset = max(0.0, offset - 1)
            log.info("resuming %s at %.0f s", item["videoId"], offset)

    async def stream(self, item, source, offset, volume):
        """Streams ffmpeg's input source, which starts at offset; (True, end)
        when it ran out, (False, position) when another sender cut us off."""
        async with self.airplay:
            mixer = Mixer(self.homepod, source, volume)
            lost = lost_packets
            self.mixer, self.offset = mixer, offset
            try:
                atv = await self.homepod.connect()
                try:
                    await self.homepod.volume(volume)
                except Exception as e:  # noqa: BLE001
                    log.warning("volume: %s", e)
                self.state = "playing"
                self.api.report(item["itemId"], "playing", offset)
                metadata = MediaMetadata(title=item["title"], artist=item["artist"])
                try:
                    await atv.stream.stream_file(mixer, metadata=metadata)
                except asyncio.CancelledError:
                    raise
                except Exception as e:  # noqa: BLE001
                    position = self.position()
                    log.info("stream cut at %.0f s: %s", position, e)
                    self.homepod.drop()
                    return False, position
                position = self.position()
                total = item.get("durationS")
                if total and position < total - 8:
                    log.info("stream ended early at %.0f of %s s", position, total)
                    self.homepod.drop()
                    return False, position
                return True, position
            finally:
                self.offset = self.position()
                # The measure of a network too slow for LATENCY_S.
                log.info("played %.0f s, %d packets sent again", mixer.song_frames / RATE, lost_packets - lost)
                self.mixer = None
                await mixer.close()

    async def announce(self, pcm, volume):
        """Plays a door clip; "mixed" into the running stream, or "alone" in
        one of its own. Returns once the room has heard it."""
        clip = Clip(pcm, volume)
        while True:
            if self.mixer and self.mixer.add(clip):
                await clip.heard
                return "mixed"
            if not self.airplay.locked():
                break
            # A stream is starting or finishing; it takes the clip or frees the HomePod.
            await asyncio.sleep(0.1)
        async with self.airplay:
            mixer = Mixer(self.homepod)
            mixer.add(clip)
            self.mixer = mixer
            try:
                atv = await self.homepod.connect()
                try:
                    mixer.volume = float(atv.audio.volume)
                    await atv.stream.stream_file(mixer, metadata=MediaMetadata(title="門口", artist="WinLab"))
                except Exception:
                    # Whatever failed, the next clip starts on a fresh connection.
                    self.homepod.drop()
                    raise
                # The stream returns when the last frame is sent; the room hears it BUFFER_S later.
                await clip.heard
                return "alone"
            finally:
                self.mixer = None
                await mixer.close()


def announce_app(player):
    async def handle(request):
        t0 = time.monotonic()
        try:
            volume = float(request.query["volume"]) if "volume" in request.query else None
        except ValueError:
            return web.json_response({"ok": False, "error": "bad volume"}, status=400)
        data = await request.read()
        if not data:
            return web.json_response({"ok": False, "error": "no audio"}, status=400)
        try:
            pcm = await decode(data)
            how = await asyncio.wait_for(player.announce(pcm, volume), len(pcm) / (RATE * FRAME) + 60)
        except Exception as e:  # noqa: BLE001
            error = str(e) or type(e).__name__
            log.warning("announce: %s", error)
            return web.json_response({"ok": False, "error": error}, status=502)
        ms = int((time.monotonic() - t0) * 1000)
        log.info("announce %s, %d ms", how, ms)
        return web.json_response({"ok": True, "how": how, "ms": ms})

    app = web.Application(client_max_size=ANNOUNCE_MAX_BYTES)
    async def volume(request):
        # The knob daemon on this host only: the port is open to the door host too.
        if request.remote not in ("127.0.0.1", "::1"):
            return web.json_response({"ok": False, "error": "local only"}, status=403)
        try:
            level = float(request.query["level"])
        except (KeyError, ValueError):
            return web.json_response({"ok": False, "error": "bad level"}, status=400)
        if not 0 <= level <= 100:
            return web.json_response({"ok": False, "error": "bad level"}, status=400)
        player.knob(level)
        return web.json_response({"ok": True})

    app.router.add_post("/announce", handle)
    app.router.add_post("/volume", volume)
    return app


async def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    for noisy in ("pyatv", "aiohttp", "zeroconf"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found")
    async with aiohttp.ClientSession() as session:
        player = Player(Api(session))
        runner = web.AppRunner(announce_app(player))
        await runner.setup()
        host, port = ANNOUNCE_LISTEN.rsplit(":", 1)
        await web.TCPSite(runner, host, int(port)).start()
        await player.run()


if __name__ == "__main__":
    asyncio.run(main())
