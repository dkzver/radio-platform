settings.log.stdout := true
settings.log.level := 3
music_dir = getenv("MUSIC_DIR")
music = playlist(mode="random", reload_mode="watch", music_dir)
music = mksafe(music)
radio = fallback(track_sensitive=true, [music, blank()])
radio = crossfade(duration=2.5, radio)
output.icecast(%mp3(bitrate=128, stereo=true, samplerate=44100),
  host="127.0.0.1", port=8000,
  password=getenv("ICECAST_SOURCE_PASSWORD"),
  mount="/radio.mp3", name="RADIO/FM", description="Music stream",
  genre="Various", radio)