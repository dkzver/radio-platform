music_dir = getenv("MUSIC_DIR")
radio = mksafe(playlist(mode="random", reload_mode="watch", music_dir))

output.icecast(%mp3(bitrate=128, stereo=true, samplerate=44100),
  host="127.0.0.1", port=8000,
  password=getenv("ICECAST_SOURCE_PASSWORD"),
  mount="/radio.mp3", name="RADIO/FM", description="Music stream",
  genre="Various", radio)
