extends SceneTree

class MatchState:
	extends Node
	var arena: Node
	var campaign = null
	var soldiers := []
	var vehicles := []
	var sim_time := 0.0

class Book:
	extends Node
	var aar = []
	var aar_recs = {}

class Personnel:
	var id := 7
	var team := 0
	var name := "艾伦"
	var nick := &"Echo-2"
	var role := 4
	var rank = 3
	var promotions := 0
	var rescues := 1
	var other_stat := 87878787
	var note_reads := 0
	var notes: String:
		get:
			note_reads += 1
			return "private-note"

class Crew:
	var records := []

class Body:
	extends Node3D
	var team := 0
	var force := 0
	var record
	var cls
	var kind := 4
	var crew
	var heli
	var hp := 100
	var dead := false
	var downed := false
	var replay_id
	var net_id := 351
	var net_cid
	var tracks_dead := false

var _failed := false
var _collector
var _sink := []
var _path := "user://veteran_cases_%d.jsonl" % OS.get_process_id()


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, reason: String) -> void:
	if not ok:
		push_error(reason)
		_failed = true


func _run() -> void:
	var dir: String = get_script().resource_path.get_base_dir().path_join("../dfl/plugins/battle_reports").simplify_path()
	_collector = load(dir.path_join("battle.gd"))
	if _collector == null or not _collector.can_instantiate():
		quit(1)
		return
	_journal()
	_delayed_journal()
	_motion()
	_reset()
	_idle(load(dir.path_join("veterans.gd")))
	if not _failed:
		print("veteran cases passed")
	quit(1 if _failed else 0)


func _start(game: MatchState, book: Book):
	_sink.clear()
	root.add_child(game)
	game.arena = Node.new()
	game.add_child(game.arena)
	book.name = "VeteranBook"
	game.add_child(book)
	var battle = _collector.new()
	battle.begin(_path, game, {"role":"host"}, false, func(row): _sink.append(row))
	battle.poll(game)
	return battle


func _read_rows() -> Array:
	var text := FileAccess.get_file_as_string(_path)
	DirAccess.remove_absolute(ProjectSettings.globalize_path(_path))
	for private in ["private-note", "not-for-export", "98765432101234567", "87878787", "bad/key", "<img>"]:
		_check(not text.contains(private), "Leaked non-allowlisted data: " + private)
	var rows := []
	for line in text.split("\n", false):
		var row = JSON.parse_string(line)
		_check(row is Dictionary, "Unreadable local JSONL row")
		if row is Dictionary:
			rows.append(row)
	return rows


func _of(rows: Array, event: String) -> Array:
	return rows.filter(func(row): return row.event == event)


func _body(game: MatchState, rec) -> Body:
	var actor := Body.new()
	actor.record = rec
	actor.team = rec.team
	game.add_child(actor)
	game.soldiers.append(actor)
	return actor


func _journal() -> void:
	var game := MatchState.new()
	var book := Book.new()
	var rec := Personnel.new()
	var other := {"id":10, "team":1, "rank":"Sgt.", "name":"<img>", "nickname":"98765432101234567",
		"bad/key":"private-note", "free_text":"not-for-export", "prop98765432101234567":42, "revives":2}
	var stale := Node.new()
	book.aar_recs = {"7":rec, 10:other, 11:null, 12:stale, 13:42, 14:{"id":15, "name":"not-for-export"},
		"invalid":{"name":"not-for-export"}, 98765432101234567:{"name":"not-for-export"}}
	stale.free()
	var actor := _body(game, rec)
	actor.position = Vector3(1.23, 4, -5.68)
	var target := _body(game, other)
	target.replay_id = 56
	var dead := _body(game, {"id":11, "team":1})
	dead.dead = true
	var hull := Body.new()
	hull.crew = Crew.new()
	hull.crew.records = [{"id":31}, null, false, {"id":31}, {"id":-1}]
	hull.set_meta("replay_id", 84)
	game.add_child(hull)
	game.vehicles.append(hull)
	var battle = _start(game, book)
	var oversized := [7, INF, -INF, NAN, 98765432101234567]
	oversized.resize(50)
	book.aar.append_array([[0, 1.2, 10, 1, 0, 0, 4, 7, 0],
		[3, 1.3, 42, -1.25, true, "private-note", rec, other, ["not-for-export"]],
		[2, 1.4, 6, 1, 11, 12, 7, 0], [0], {"bad/key":"private-note"}, oversized])
	game.sim_time = 4.99
	target.downed = true
	battle.poll(game)
	actor.position.x = 9.33
	game.sim_time = 5.0
	battle.poll(game)
	battle.poll(game)
	actor.replay_id = 72
	battle.poll(game)
	game.sim_time = 10.0
	battle.poll(game)
	rec.rank = "Lt."
	rec.promotions += 1
	book.aar_recs[7] = {"team":1, "name":"Robin"}
	battle.finish(game, "ended")
	var rows := _read_rows()
	var profiles := _of(rows, "veteran")
	_check(profiles.size() == 4, "Expected two initial profiles, one promotion and a separate team")
	if profiles.size() == 4:
		_check(profiles[0].name == "艾伦" and profiles[0].nickname == "Echo-2" and profiles[0].rank == 3 and profiles[0].rescues == 1,
			"Script record and allowlisted names/counters were not captured")
		_check(profiles[1].revives == 2 and not profiles[1].has("name") and not profiles[1].has("nickname"), "Unsafe dictionary labels")
		_check(profiles[2].rank == "Lt." and profiles[2].promotions == 1 and profiles[2].team == 0, "Missing terminal promotion without a new event")
		_check(profiles[3].record == 7 and profiles[3].team == 1 and profiles[3].name == "Robin", "Merged military IDs across teams")
	var fields := {}
	for row in _of(rows, "veteran_fields"):
		fields.merge(row.fields)
	_check(fields.get("other_stat") == "int" and fields.get("free_text") == "String", "Missing safe field names or types")
	_check(rec.note_reads == 0, "An unlisted record getter was invoked")
	var journal := rows.filter(func(row): return row.has("index"))
	_check(journal.size() == 6, "AAR index omitted or duplicated")
	if journal.size() == 6:
		for i in journal.size():
			_check(journal[i].index == i and journal[i].epoch == 1, "Changed AAR index or epoch")
		_check(journal[0].event == "aar_down" and journal[0].native_type == 0 and journal[0].source_role == 4 and journal[0].attribution == "native", "Broken DOWN attribution")
		_check(journal[2].event == "aar_hull" and journal[2].native_type == 2 and journal[2].xz == [11.0, 12.0], "Broken HULL decoding")
		_check(journal[1].event == "native_event" and journal[1].native_time == 1.3 and journal[1].shape[5] == "String" and
			journal[1].values == [3.0, 1.3, 42.0, -1.25, true, null, null, null, null], "Lost positional evidence or exposed arbitrary event values")
		_check(journal[3].native_type == 0 and journal[3].event == "native_event" and journal[4].container == "Dictionary", "Malformed entries not isolated")
		_check(journal[5].get("size") == 50 and journal[5].values.size() == 32 and journal[5].values.slice(1, 5) == [null, null, null, null], "Unbounded event probe")
	var units := _of(rows, "unit")
	_check(units.size() == 5, "Missing late replay ID or duplicate unit observations")
	if units.size() == 5:
		_check(units[0].record == 7 and units[0].epoch == 1 and not units[0].has("replay_id"), "Replay ID guessed from an unrelated ID")
		_check(units[3].crew_records == [31.0] and units[3].replay_id == 84, "Lost crew or explicit replay metadata")
		_check(units[4].unit == units[0].unit and units[4].replay_id == 72, "Late replay identity not linked to original body")
	var anchors := _of(rows, "anchors")
	_check(anchors.size() == 2, "Missing anchor, duplicate paused anchor, or anchors for dead/identified units")
	if anchors.size() == 2:
		_check(anchors[0].positions == [[1.0, [1.2, -5.7]]] and anchors[1].sim_time == 5 and anchors[1].positions == [[1.0, [9.3, -5.7]]], "Incorrect anchor cadence, unit or coordinates")
	_check(_of(_sink, "unit").size() == 4 and _of(_sink, "aar_down").size() == 1 and _of(_sink, "aar_hull").size() == 1,
		"Probe changed the live event count")
	for row in _sink:
		_check(row.event not in ["veteran", "veteran_fields", "native_event", "anchors"] and not row.has("shape") and not row.has("values") and not row.has("native_type"), "Probe reached live sink")
		if row.event == "unit":
			_check(not row.has("epoch") and row.get("replay_id") != 84, "Local unit metadata reached live sink")
	game.free()


func _delayed_journal() -> void:
	var game := MatchState.new()
	var book := Book.new()
	book.aar = null
	var rec := Personnel.new()
	book.aar_recs = {7:rec}
	_body(game, rec)
	_body(game, {"team":1, "id":23})
	var battle = _start(game, book)
	book.aar = [[0, 1, 23, 1, 0, 0, 4, 7, 0]]
	battle.poll(game)
	battle.finish(game, "ended")
	var rows := _read_rows()
	_check(_of(_sink, "book").size() == 1 and _of(_sink, "book")[0].initial_size == 1, "AAR initialization was lost")
	_check(_of(rows, "aar_down")[0].attribution == "preexisting", "Credited history to a new body")
	game.free()


func _motion() -> void:
	for mode in ["unique", "crowded", "twice", "off_path", "late", "drift", "gap"]:
		var game := MatchState.new()
		var book := Book.new()
		for i in (2 if mode == "crowded" else 1):
			var target := Body.new()
			target.team = 1
			target.kind = 15
			target.heli = Crew.new()
			game.add_child(target)
			game.vehicles.append(target)
		var battle = _start(game, book)
		game.sim_time = 0.1
		game.vehicles[0].net_cid = 44
		game.vehicles[0].tracks_dead = true
		if mode == "gap":
			game.vehicles[0].heli = null
		battle.poll(game)
		game.sim_time = 0.35
		for u in game.vehicles:
			u.position.x = 6
			u.hp = 0
		if mode == "drift":
			battle.poll(game)
			game.sim_time = 0.6
			game.vehicles[0].position.x = 12
			book.aar.append([2, 0.475, 15, 1, 9, 0, -1, -1])
		else:
			book.aar.append([2, 0.225 if mode != "late" else 0.05, 15, 1, 3, 4 if mode == "off_path" else 0, -1, -1])
		if mode == "twice":
			book.aar.append(book.aar[0].duplicate())
		battle.poll(game)
		battle.finish(game, "ended")
		var rows := _read_rows()
		_check(_of(rows, "unit").back().get("net_cid") == 44, "Late local network observation was lost")
		_check(_of(rows, "track_change").size() == 1, "Missing change or repeated track observation")
		_check(_of(rows, "aar_hull").size() == book.aar.size(), "Lost a moving wreck claim")
		for r in _of(rows, "aar_hull"):
			_check(not r.has("victim") and (r.get("motion_candidate") == 1) == (mode in ["unique", "drift"]), "Incorrect motion evidence: " + mode)
		for r in _sink:
			_check(not r.has("net_cid") and not r.has("_moving") and r.event != "track_change", "Leaked local-only evidence")
			if r.event == "aar_hull":
				_check((r.get("motion_candidate") == 1) == (mode in ["unique", "drift"]) and not r.has("victim"), "Shared motion hint changed credit")
		game.free()


func _reset() -> void:
	var game := MatchState.new()
	var book := Book.new()
	var rec := Personnel.new()
	book.aar_recs = [rec, {"name":"not-for-export"}]
	_body(game, rec)
	var target := _body(game, {"team":1, "id":23})
	var battle = _start(game, book)
	book.aar.append([0, 1, 23, 1, 0, 0, 4, 7, 0])
	target.downed = true
	battle.poll(game)
	book.aar = [[0, 1, 91, 1, 0, 0, 4, 7, 0]]
	target.dead = true
	battle.poll(game)
	book.aar.clear()
	battle.poll(game)
	game.arena = null
	rec.rescues += 1
	battle.finish(game, "ended")
	var rows := _read_rows()
	var profiles := _of(rows, "veteran")
	_check(profiles.size() == 4, "Profile deduplication escaped epoch or missed arena teardown")
	if profiles.size() == 4:
		_check(profiles[0].epoch == 1 and profiles[1].epoch == 2 and profiles[2].epoch == 3 and profiles[3].epoch == 3 and profiles[3].rescues == 2, "Wrong terminal rescue or profile epoch")
	var deaths := _of(rows, "soldier_death")
	_check(deaths.size() == 1 and not deaths[0].has("preceding_down"), "Reused a DOWN credit across a journal reset")
	var events := _of(rows, "aar_down")
	_check(events.size() == 2 and events[1].index == 0 and events[1].epoch == 2 and events[1].victim_record == 91,
		"Clear and refill with the same length, type and time was missed")
	game.free()


func _idle(script: Script) -> void:
	var probe = script.new()
	var rows := []
	var rec := Personnel.new()
	var records := {7:rec}
	var collect := func(row): rows.append(row)
	probe.sample(records, 1, 0, false, false, collect)
	rec.rank = 4
	probe.sample(records, 1, 10, false, false, collect)
	_check(_of(rows, "veteran").size() == 1, "Idle scan was not throttled")
	probe.sample(records, 1, 6000, false, false, collect)
	probe.sample(records, 1, 12000, false, false, collect)
	var profiles := _of(rows, "veteran")
	_check(profiles.size() == 2 and profiles[1].rank == 4, "Missed idle update or emitted an unchanged profile")
