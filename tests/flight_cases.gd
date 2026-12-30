extends SceneTree

class MatchState:
	extends Node
	var arena: Node
	var campaign = null
	var soldiers := []
	var vehicles := []
	var sim_time = 0.0

class Rotor:
	var aircrew := []

class Body:
	extends Node3D
	var team := 0
	var force := 0
	var kind := 4
	var record
	var cls
	var crew
	var heli
	var hp = 100
	var dead := false
	var downed := false
	var hit_by
	var hit_by_ms = 0
	var replay_id
	var net_id := 301

class Rifle:
	extends Body
	signal fired(who, origin, end, hit)

class Book:
	extends Node
	var aar := []
	var aar_recs := {}

var _failed := false
var _collector
var _path := "user://flight_cases_%d.jsonl" % OS.get_process_id()


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, reason: String) -> void:
	if not ok:
		push_error(reason)
		_failed = true


func _run() -> void:
	var dir: String = get_script().resource_path.get_base_dir().path_join("../dfl/plugins/battle_reports").simplify_path()
	_collector = load(dir.path_join("battle.gd"))
	var recorder = load(dir.path_join("flight.gd"))
	if _collector == null or not _collector.can_instantiate() or recorder == null or not recorder.can_instantiate():
		quit(1)
		return
	_losses()
	_continuity()
	_hints(recorder.new())
	_shots()
	_compact()
	if not _failed:
		print("flight cases passed")
	quit(1 if _failed else 0)


func _live(row: Dictionary) -> void:
	_check(row.event not in ["vehicle_hit", "flight_recorder"], "Local evidence reached the live sink")


func _start(game: MatchState):
	root.add_child(game)
	game.arena = Node.new()
	game.add_child(game.arena)
	var battle = _collector.new()
	battle.begin(_path, game, {"role":"host"}, false, _live)
	battle.poll(game)
	return battle


func _finish(battle, game: MatchState) -> Array:
	battle.finish(game, "ended")
	game.free()
	var text := FileAccess.get_file_as_string(_path)
	DirAccess.remove_absolute(ProjectSettings.globalize_path(_path))
	var rows := []
	for line in text.split("\n", false):
		var row = JSON.parse_string(line)
		_check(row is Dictionary, "Unreadable capture row")
		if row is Dictionary and row.event in ["vehicle_hit", "flight_recorder"]:
			rows.append(row)
	return rows


func _shots() -> void:
	for mode in ["unique", "mixed", "stale", "changed", "friendly", "native", "revived"]:
		var game := MatchState.new()
		var book := Book.new()
		book.name = "VeteranBook"
		game.add_child(book)
		for i in 3:
			var s := Rifle.new()
			s.team = 1 if i == 2 and mode != "friendly" else 0
			s.record = {"id":10 + i}
			game.soldiers.append(s)
			game.add_child(s)
		var gun: Rifle = game.soldiers[0]
		var target: Rifle = game.soldiers[2]
		var battle = _start(game)
		game.sim_time = 0.2
		gun.fired.emit(gun, Vector3.ZERO, Vector3.ONE, target)
		if mode == "mixed":
			game.soldiers[1].fired.emit(game.soldiers[1], Vector3.ZERO, Vector3.ONE, target)
		if mode == "changed":
			gun.record = {"id":21}
		if mode == "stale":
			battle.poll(game)
		target.downed = true
		book.aar.append([0,0.2,12,target.team,0,0,0,10 if mode == "native" else -1,0 if mode == "native" else -1])
		battle.poll(game)
		if mode == "revived":
			target.downed = false
			battle.poll(game)
			target.dead = true
			battle.poll(game)
		battle.finish(game,"ended")
		_check(gun.fired.get_connections().is_empty(), "Leaked the shooter subscription after the round")
		var rows := FileAccess.get_file_as_string(_path).split("\n", false)
		var seen := 0
		for line in rows:
			var row: Dictionary = JSON.parse_string(line)
			if row.event == "aar_down":
				seen += 1
				_check(row.has("impact") == (mode in ["unique","revived"]), "Misclassified direct contact: " + mode)
				_check((row.attribution == "native") == (mode == "native"), "Contact changed attribution")
				if row.has("impact"):
					_check(row.impact.record == 10 and row.impact.unit == 1, "Wrong shooter on direct contact")
			elif row.event == "soldier_death":
				_check(not row.has("impact") and not row.has("preceding_down"), "Pre-recovery contact leaked to death")
		_check(seen == 1, "Lost the original casualty: " + mode)
		DirAccess.remove_absolute(ProjectSettings.globalize_path(_path))
		game.free()


func _compact() -> void:
	var game := MatchState.new()
	var heli := _vehicle(game, true)
	var gun := _vehicle(game, false)
	gun.team = 1
	var battle = _start(game)
	game.sim_time = 0.25
	heli.position = Vector3(3,-2,4)
	heli.hit_by = gun
	heli.hit_by_ms = Time.get_ticks_msec()
	heli.hp = 0
	battle.finish(game,"ended")
	var rows := FileAccess.get_file_as_string(_path).split("\n", false)
	var losses := 0
	for line in rows:
		var r: Dictionary = JSON.parse_string(line)
		if r.event != "vehicle_loss":
			continue
		losses += 1
		_check(r.telemetry == {"duration":0.25,"travel":5.0,"climb":-2.0}, "Incorrect terminal flight summary")
		_check(r.damage.before == 100 and r.damage.after == 0 and r.damage.hint.unit == 2, "Missing late-scanned source")
	_check(losses == 1, "Missing or repeated compact helicopter evidence")
	DirAccess.remove_absolute(ProjectSettings.globalize_path(_path))
	game.free()


func _vehicle(game: MatchState, helicopter: bool) -> Body:
	var body := Body.new()
	if helicopter:
		body.heli = Rotor.new()
		body.kind = 6
	game.add_child(body)
	game.vehicles.append(body)
	return body


func _losses() -> void:
	var game := MatchState.new()
	var ground := _vehicle(game, false)
	var helicopter := _vehicle(game, true)
	var wreck := _vehicle(game, true)
	wreck.hp = 0
	var battle = _start(game)
	for i in range(1, 41):
		game.sim_time = i / 10.0
		helicopter.position = Vector3(i, 100 - i, -i)
		if i == 10:
			ground.hp = 65.5
		if i == 11:
			ground.hp = 80
		battle.poll(game)
	helicopter.heli = null
	helicopter.position = Vector3(41, 2, -41)
	helicopter.hp = 0
	ground.hp = -1
	# A terminal sample can share the last simulation timestamp.
	battle.poll(game)
	var rows := _finish(battle, game)
	_check(rows.size() == 4, "Expected three HP drops and one helicopter loss, even after a repeated final poll")
	if rows.size() != 4:
		return
	_check(rows[0].event == "vehicle_hit" and rows[0].hp_before == 100 and rows[0].hp_after == 65.5 and rows[0].sim_time == 1,
		"Ground hit was not recorded in the poll that observed it")
	_check(rows[1].unit == rows[0].unit and rows[1].hp_before == 80 and rows[1].hp_after == -1, "Repair or terminal HP mishandled")
	_check(rows[2].event == "vehicle_hit" and rows[2].unit != rows[0].unit and rows[2].hp_after == 0, "Missing helicopter hit")
	var loss: Dictionary = rows[3]
	_check(loss.event == "flight_recorder" and loss.unit == rows[2].unit, "Flight data attributed to another hull")
	var points: Array = loss.get("samples", [])
	_check(points.size() == 32, "Flight history did not wrap at its bound")
	if points.size() == 32:
		for i in 31:
			var p: Array = points[i]
			var x := i + 9
			_check(is_equal_approx(p[0], x / 10.0) and p[1] == x and p[2] == 100 - x and p[3] == -x and p[4] == 100,
				"Flight history is out of order or lost a coordinate")
		var last: Array = points.back()
		_check(last[0] == 4 and last[1] == 41 and last[2] == 2 and last[3] == -41 and last[4] == 0, "Missing final position on component teardown")


func _continuity() -> void:
	var game := MatchState.new()
	var helicopter := _vehicle(game, true)
	var battle = _start(game)
	for t in [1, 3, 6, 7]:
		game.sim_time = t
		battle.poll(game)
	game.sim_time = 8
	helicopter.dead = true
	battle.poll(game)
	helicopter.dead = false
	helicopter.hp = 50
	battle.poll(game)
	game.vehicles.clear()
	battle.poll(game)
	game.vehicles.append(helicopter)
	helicopter.hp = 40
	battle.poll(game)
	game.sim_time = 30
	helicopter.hp = 30
	battle.poll(game)
	game.sim_time = 2
	helicopter.hp = 20
	battle.poll(game)
	game.sim_time = 3
	helicopter.hp = 0
	var rows := _finish(battle, game)
	_check(rows.size() == 3, "Inferred damage across a respawn, gap or time discontinuity")
	if rows.size() != 3:
		return
	var first: Array = rows[0].get("samples", [])
	var second: Array = rows[2].get("samples", [])
	_check(first.size() == 4 and first[0][0] == 3 and first.back()[0] == 8, "Flight buffer kept observations older than six seconds")
	_check(rows[0].unit != rows[2].unit and rows[1].unit == rows[2].unit and rows[1].hp_before == 20,
		"Respawn reused the destroyed unit's damage baseline")
	_check(second.size() == 2 and second[0][0] == 2 and second[1][0] == 3, "Previous life or clock leaked into the final poll")


func _hints(recorder) -> void:
	var rows := []
	var collect := func(row): rows.append(row)
	var v := Body.new()
	var source := Body.new()
	var info := {"unit":1, "kind":4, "since":1, "epoch":0}
	var known := {"unit":2, "team":1, "force":0, "crew":null, "kind":9, "record":73, "owner":5, "since":1, "seen":1}
	var units := {source.get_instance_id():known}
	v.hit_by = source
	for poll in range(1, 9):
		known.seen = poll
		match poll:
			2:
				known.seen = poll - 1
				v.hit_by_ms = Time.get_ticks_msec()
			4:
				v.hit_by_ms = null
			5:
				known.since = poll
				known.owner = 6
				v.hit_by_ms = Time.get_ticks_msec()
			6:
				known.seen -= 1
				v.hit_by_ms = Time.get_ticks_msec() + 10000
			7:
				v.hit_by_ms = -1
			8:
				source.free()
				v.hit_by_ms = Time.get_ticks_msec()
		recorder.sample(v, info, 110 - 10 * poll, false, null, poll, units, collect)
		if poll == 2:
			known.seen = poll # Source follows its target in the scan.
		recorder.prune(poll)
	_check(rows.size() == 7, "HP drops require neither a working simulation clock nor a valid hit object")
	if rows.size() == 7:
		var hint: Dictionary = rows[0].get("hint", {})
		_check(hint.get("unit") == 2 and hint.get("player") == 5 and hint.get("record") == 73 and hint.get("category") == "soldier",
			"Hint lost its observed seat or confused player, record and unit IDs")
		for i in rows.size():
			_check(not rows[i].has("source") and not rows[i].has("attribution"), "Hit evidence promoted to kill credit")
			if i > 0:
				_check(not rows[i].has("hint"), "Stale hit, switched seat or invalid actor identified a new source")
	recorder.sample(v, info, NAN, false, null, 9, units, collect)
	recorder.sample(v, info, 10, false, null, 10, units, collect)
	_check(rows.size() == 7, "Invalid HP bridged two unrelated samples")
	v.free()
