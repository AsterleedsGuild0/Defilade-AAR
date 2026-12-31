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
	_rates(recorder)
	_continuity()
	_hints(recorder.new())
	_windows(recorder)
	_claim_times()
	_untimed_wrecks()
	_shots()
	_compact(load(dir.path_join("events.gd")))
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


func _claim_times() -> void:
	for native in [1.249, 1.25, 2.05, 2.051]:
		var game := MatchState.new()
		var book := Book.new()
		book.name = "VeteranBook"
		game.add_child(book)
		var target := _vehicle(game, true)
		var battle = _start(game)
		game.sim_time = 2.0
		target.hp = 0
		book.aar.append([2, native, target.kind, target.team, 0, 0, -1, -1])
		battle.finish(game, "ended")
		var seen := 0
		for line in FileAccess.get_file_as_string(_path).split("\n", false):
			var row: Dictionary = JSON.parse_string(line)
			if row.event == "aar_hull":
				seen += 1
				_check(row.has("victim") == (native >= 1.25 and native <= 2.05) and not row.has("motion_candidate"),
					"Exact coordinates bypassed the native-time window: " + str(native))
		_check(seen == 1, "A clock mismatch must not discard the native event")
		DirAccess.remove_absolute(ProjectSettings.globalize_path(_path))
		game.free()


func _untimed_wrecks() -> void:
	for mode in ["current", "previous", "both"]:
		var game := MatchState.new()
		var book := Book.new()
		book.name = "VeteranBook"
		game.add_child(book)
		var a := _vehicle(game, true)
		var b := _vehicle(game, true)
		var battle = _start(game)
		game.sim_time = 1.0
		b.hp = 50
		battle.poll(game)
		game.sim_time = 1.125
		b.hp = 80
		if mode != "current":
			a.hp = 0
		battle.poll(game)
		game.sim_time = 1.25
		b.dead = mode != "previous"
		book.aar.append([2, null, b.kind, b.team, 0, 0, -1, -1])
		battle.finish(game, "ended")
		var seen := 0
		var repaired := false
		for line in FileAccess.get_file_as_string(_path).split("\n", false):
			var row: Dictionary = JSON.parse_string(line)
			if row.event == "aar_hull":
				seen += 1
				_check(row.has("victim") == (mode == "current"), "Untimed wreck assigned despite ambiguity: " + mode)
			if row.event == "vehicle_loss" and row.unit == 2:
				repaired = row.has("damage") and row.damage == null
		_check(seen == 1 and repaired == (mode != "previous"), "Missing loss or repair invalidation: " + mode)
		DirAccess.remove_absolute(ProjectSettings.globalize_path(_path))
		game.free()


func _compact(events) -> void:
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
		var projected: Dictionary = events.project(r)
		_check(projected.telemetry == r.telemetry and projected.damage.hint.unit == 2, "Compact evidence lost in transit")
		_check(not projected.has("last_hit") and not projected.has("elapsed_ms") and not projected.has("xz")
			and not projected.has("samples") and not projected.damage.has("hit_by_ms"), "Private impact or flight data reached sync")
	var claim := {"event":"aar_hull", "sim_time":2.0, "epoch":1, "index":1, "source_record":-1, "source_team":-1,
		"victim_kind":6, "victim_team":0, "motion_candidate":1, "attribution":"unknown"}
	for native in [0.499, 0.5, 2.0, 2.001]:
		claim.native_time = native
		var projected: Dictionary = events.project(claim)
		_check(projected.has("motion_candidate") == (native >= 0.5 and native <= 2.0) and not projected.has("victim"),
			"Compact motion candidate outside its two-poll bracket: " + str(native))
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
	_check(not points.is_empty() and points.front()[0] == 0, "Short flight lost its start")
	if points.is_empty():
		return
	var previous := -1.0
	for p in points:
		_check(p[0] > previous, "Flight history duplicated a paused timestamp or broke chronological order")
		previous = p[0]
		if p[0] > 0 and p[0] < 4:
			var x := roundi(p[0] * 10)
			_check(p[1] == x and p[2] == 100 - x and p[3] == -x and p[4] == 100, "Flight history lost a coordinate")
	var last: Array = points.back()
	_check(last[0] == 4 and last[1] == 41 and last[2] == 2 and last[3] == -41 and last[4] == 0, "Missing final position on component teardown")


func _rates(recorder) -> void:
	var heli := Body.new()
	heli.heli = Rotor.new()
	root.add_child(heli)
	for hz in [4.0, 7.5, 10.0, 20.0, 60.0]:
		var flight = recorder.new()
		var info := {"unit":1, "kind":6, "since":1, "epoch":0}
		var rows := []
		var collect := func(row): rows.append(row)
		var end := roundi(12 * hz)
		var units := {}
		for i in range(end + 1):
			heli.position = Vector3(i, -i, 0)
			flight.sample(heli, info, 100, i == end, i / hz, i + 1, units, collect, 1000 + i * 250)
		_check(rows.size() == 1 and info.has("telemetry"), "Missing terminal summary at %s Hz" % hz)
		if rows.size() != 1 or not info.has("telemetry"):
			continue
		var points: Array = rows[0].samples
		_check(points.size() <= 62 and is_equal_approx(points.front()[0], 6.0) and points.back()[0] == 12.0,
			"Flight tail truncated or unbounded at %s Hz" % hz)
		_check(is_equal_approx(info.telemetry.duration, 6.0) and is_equal_approx(info.telemetry.travel, 6.0 * hz)
			and is_equal_approx(info.telemetry.climb, -6.0 * hz), "Compact and raw flight tails differ at %s Hz" % hz)
		_check(info.air_pos.x == end - 1 and is_equal_approx(info.air_time, (end - 1) / hz),
			"Coalescing discarded the last live motion bracket at %s Hz" % hz)
		for i in range(1, points.size()):
			_check(points[i][0] > points[i-1][0] and points[i][1] == roundi(points[i][0] * hz),
				"Flight samples lost order or coordinates after wraparound")
	heli.free()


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


func _windows(recorder) -> void:
	var v := Body.new()
	var source := Body.new()
	v.hit_by = source
	var known := {"unit":2, "team":1, "force":0, "crew":null, "kind":9, "record":12, "owner":-1, "since":1, "seen":2}
	var units := {source.get_instance_id():known}
	for mode in ["edge", "old_stamp", "future_stamp", "poll_gap", "paused", "old_impact", "sim_gap", "repair", "missing"]:
		var flight = recorder.new()
		var rows := []
		var collect := func(row): rows.append(row)
		var info := {"unit":1, "kind":4, "since":1, "epoch":0}
		v.hit_by_ms = 0
		flight.sample(v, info, 100, false, 2.0, 1, units, collect, 1000)
		v.hit_by_ms = 1050
		if mode == "old_stamp":
			v.hit_by_ms = 999
		elif mode == "future_stamp":
			v.hit_by_ms = 1251
		elif mode == "poll_gap":
			v.hit_by_ms = 1799
		var at := 1800 if mode == "poll_gap" else 1250
		flight.sample(v, info, 50, false, 2.25, 2, units, collect, at)
		flight.prune(2)
		var fresh: bool = mode not in ["old_stamp", "future_stamp", "poll_gap"]
		_check(rows.size() == 1 and rows[0].has("hint") == fresh, "Incorrect hit-window source: " + mode)
		var hp := 80 if mode == "repair" else 50
		flight.sample(v, info, hp, false, null if mode == "missing" else 2.25, 3, units, collect, at)
		var lost_at := 2001 if mode == "paused" else (1801 if mode == "old_impact" else 1800)
		flight.sample(v, info, hp, true, 3.001 if mode == "sim_gap" else 2.25, 4, units, collect, lost_at)
		_check(info.has("damage") == (mode not in ["paused", "sim_gap", "repair", "missing"]), "Stale HP summary: " + mode)
		_check(info.get("damage", {}).has("hint") == (mode == "edge"), "Stale source survived compact projection: " + mode)
	source.free()
	v.free()
