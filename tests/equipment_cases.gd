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
	var aar := []
	var aar_recs := {}

class Role:
	var kind := 4

class Crew:
	var records := []
	var aircrew := []

class Body:
	extends Node3D
	var team := 0
	var force := 0
	var record = {"id":21}
	var cls := Role.new()
	var dead := false
	var downed := false
	var crew
	var heli
	var kind := 2
	var hp := 100
	var weapon_id = 7
	var pistol_out := false
	var rifle_down = false
	var _rpg_in_hand := false
	var salvaging := false
	var salvage_from
	var salvage_cls
	var salvage_mags = 0
	var salvage_nades = 0
	var last_shot_kind := 1
	var ammo := 9
	var reads := 0
	var weapon_label: String:
		get:
			reads += 1
			return "private-label"

const EVENTS := ["role_change", "weapon_change", "weapon_state", "salvage", "crew_enter", "crew_exit"]

var _failed := false
var _collector
var _path := "user://equipment_cases_%d.jsonl" % OS.get_process_id()


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, reason: String) -> void:
	if not ok:
		_failed = true
		push_error(reason)


func _run() -> void:
	var dir: String = get_script().resource_path.get_base_dir().path_join("../dfl/plugins/battle_reports").simplify_path()
	_collector = load(dir.path_join("battle.gd"))
	if _collector == null or not _collector.can_instantiate():
		quit(1)
		return
	_soldier()
	_discontinuities()
	_crew()
	if not _failed:
		print("equipment cases passed")
	quit(1 if _failed else 0)


func _start(game: MatchState):
	root.add_child(game)
	game.arena = Node.new()
	game.add_child(game.arena)
	var book := Book.new()
	book.name = "VeteranBook"
	game.add_child(book)
	var battle = _collector.new()
	battle.begin(_path, game, {"role":"host"}, false, func(row): _check(row.event not in EVENTS, "Equipment reached live sink"))
	battle.poll(game)
	return battle


func _finish(game: MatchState, battle) -> Array:
	battle.finish(game, "ended")
	game.free()
	var text := FileAccess.get_file_as_string(_path)
	DirAccess.remove_absolute(ProjectSettings.globalize_path(_path))
	for private in ["private-label", "private-weapon", "98765432101234567"]:
		_check(not text.contains(private), "Non-allowlisted equipment data in log")
	var rows := []
	for line in text.split("\n", false):
		var row = JSON.parse_string(line)
		if row is Dictionary and row.event in EVENTS:
			rows.append(row)
	return rows


func _soldier() -> void:
	var game := MatchState.new()
	var s := Body.new()
	var target := Body.new()
	target.team = 1
	target.record = {"id":34}
	game.add_child(target)
	game.add_child(s)
	game.soldiers.append(s)
	var battle = _start(game)
	s.cls.kind = 8
	s.last_shot_kind = 5
	s.ammo -= 1
	battle.poll(game)
	s.salvaging = true
	s.salvage_from = target
	s.salvage_cls = target.cls
	s.salvage_mags = 2
	s.salvage_nades = "private-weapon"
	battle.poll(game)
	battle.poll(game)
	s.salvaging = false
	target.free()
	battle.poll(game)
	s.weapon_id = 12
	s.pistol_out = true
	s.rifle_down = true
	s._rpg_in_hand = true
	battle.poll(game)
	_check(s.reads == 0, "Unlisted equipment getter invoked")
	var rows := _finish(game, battle)
	_check(rows.size() == 7, "Missing, duplicate or invented equipment observation")
	if rows.size() != 7:
		return
	var role: Dictionary = rows[0]
	_check(role.event == "role_change" and role.from == 4 and role.to == 8 and role.actor.kind == 8 and role.poll == 2,
		"Role change attributed to an old class or treated as a weapon pickup")
	var search: Dictionary = rows[1]
	_check(search.event == "salvage" and search.active and search.source_record == 34 and search.source_team == 1 and
		search.salvage_cls_kind == 4 and search.salvage_mags == 2 and not search.has("salvage_nades"), "Lost direct salvage evidence")
	_check(rows[2].event == "salvage" and not rows[2].active and not rows[2].has("source_record"), "Stale salvage target")
	var states := {}
	var weapons := 0
	for row in rows:
		_check(row.actor.unit == role.actor.unit and row.actor.record == 21 and row.epoch == 1, "Wrong soldier or book")
		if row.event == "weapon_change":
			weapons += 1
			_check(row.field == "weapon_id" and row.from == 7 and row.to == 12 and row.poll == 6, "Incorrect weapon transition")
		elif row.event == "weapon_state":
			states[row.field] = row.from == false and row.to == true
	_check(weapons == 1, "Missing or duplicate weapon transition")
	_check(states == {"rifle_down":true, "pistol_out":true, "_rpg_in_hand":true}, "Handling mistaken for a new weapon")


func _discontinuities() -> void:
	var game := MatchState.new()
	var s := Body.new()
	game.add_child(s)
	game.soldiers.append(s)
	var battle = _start(game)
	for invalid in [null, -1, 98765432101234567, "private-weapon", true, 2.5]:
		s.weapon_id = invalid
		battle.poll(game)
		s.weapon_id = 10 + int(game.sim_time)
		game.sim_time += 1
		battle.poll(game)
	game.soldiers.clear()
	battle.poll(game)
	s.weapon_id = 20
	s.cls.kind = 1
	s.salvaging = true
	game.soldiers.append(s)
	battle.poll(game)
	s.record = {"id":22}
	s.weapon_id = 21
	s.cls.kind = 2
	s.salvaging = false
	battle.poll(game)
	var book = game.get_node("VeteranBook")
	book.aar.append([3, 1])
	battle.poll(game)
	book.aar.clear()
	s.weapon_id = 22
	s.cls.kind = 3
	battle.poll(game)
	s.weapon_id = 23
	battle.poll(game)
	var rows := _finish(game, battle)
	_check(rows.size() == 1 and rows[0].event == "weapon_change" and rows[0].from == 22 and rows[0].to == 23 and
		rows[0].actor.record == 22 and rows[0].epoch == 2, "Bridged a field gap, absent soldier, reused node or book reset")


func _crew() -> void:
	var game := MatchState.new()
	var hull := Body.new()
	var roster := Crew.new()
	roster.records = [{"id":10}, {"id":11}]
	hull.crew = roster
	hull.heli = Crew.new()
	hull.heli.aircrew = [{"id":12}]
	game.add_child(hull)
	game.vehicles.append(hull)
	var battle = _start(game)
	roster.records.reverse()
	battle.poll(game)
	hull.crew = null
	battle.poll(game)
	hull.crew = roster
	battle.poll(game)
	roster.records = [{"id":10}, {"id":12}, {"id":13}, {"id":13}]
	hull.heli.aircrew.clear()
	battle.poll(game)
	roster.records = [{"id":10}, {"id":12}, {"id":-1}]
	battle.poll(game)
	roster.records[2] = {"id":13}
	battle.poll(game)
	hull.hp = 0
	roster.records.clear()
	battle.poll(game)
	var rows := _finish(game, battle)
	_check(rows.size() == 2, "Crew changed on initialization, reordered seats, missing roster or destruction")
	if rows.size() == 2:
		_check(rows[0].event == "crew_exit" and rows[0].record == 11 and rows[1].event == "crew_enter" and rows[1].record == 13,
			"Did not compute membership difference across crew feeds")
		_check(rows[0].vehicle.category == "vehicle" and rows[0].vehicle.unit == rows[1].vehicle.unit and
			rows[0].poll == 5 and rows[1].poll == 5 and rows[1].epoch == 1, "Crew evidence lacks a common hull and poll")
