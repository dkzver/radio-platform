# Music-only MVP stream. Automation will replace the playlist source in a later milestone.
settings.log.stdout := true
settings.log.level := 3

music = playlist(mode="random", reload_mode="watch", "/music")
music = mksafe(music)
radio = fallback(track_sensitive=true, [music, blank()])
radio = amplify(1.0, radio)
radio = crossfade(duration=3.0, radio)

output.icecast(
  %mp3(bitrate=128, stereo=true, samplerate=44100),
  host="icecast",
  port=8000,
  password=getenv("ICECAST_SOURCE_PASSWORD", "change-this-source-password"),
  mount="/radio.mp3",
  name="Radio Platform",
  description="Music stream",
  genre="Various",
  url="http://localhost:5173",
  radio
)
