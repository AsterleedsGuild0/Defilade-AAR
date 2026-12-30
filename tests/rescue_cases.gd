extends SceneTree

class MatchState:
	extends Node
	var arena: Node
	var campaign = null
	var soldiers := []
	var vehicles := []
	var sim_time := 0.0

class Body:
	extends Node3D
	var team := 0
	var force := 0
	var record
	var cls
	var dead := false
	var downed := false
	var heal_target
	var heal_progress = 0.0
	var being_healed = false
	var rescue_holder
	var drag_target

var _failed := false
var _collector
var _rows := []
var _path := "user://rescue_cases_%d.jsonl" % OS.get_process_id()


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
	_chain()
	for mode in ["drag", "numeric", "inactive", "invalid_progress", "enemy", "ambiguous", "stopped",
			"retarget", "handoff", "contradiction", "reused", "missing", "downed", "stall", "rewind", "death"]:
		_reject(mode)
	if not _failed:
		print("rescue cases passed")
	quit(1 if _failed else 0)


func _body(game: MatchState, rid: int, slot := 0) -> Body:
	var body := Body.new()
	body.record = {"id":rid}
	body.force = slot
	game.add_child(body)
	game.soldiers.append(body)
	return body


func _capture(row: Dictionary) -> void:
	if row.event in ["soldier_recovered", "soldier_death"]:
		_rows.append(row)
	else:
		_check(not row.has("rescuer") and not row.has("rescue_basis"), "Rescue evidence leaked to " + row.event)


func _start(game: MatchState):
	_rows.clear()
	root.add_child(game)
	game.arena = Node.new()
	game.add_child(game.arena)
	var battle = _collector.new()
	battle.begin(_path, game, {"role":"host"}, false, _capture)
	battle.poll(game)
	return battle


func _tick(battle, game: MatchState, step := 0.25) -> void:
	game.sim_time += step
	battle.poll(game)


func _finish(battle, game: MatchState) -> void:
	battle.finish(game, "ended")
	game.free()
	DirAccess.remove_absolute(ProjectSettings.globalize_path(_path))


func _unattributed(row: Dictionary, label: String) -> void:
	_check(not row.has("rescuer") and not row.has("rescue_basis"), "False attribution: " + label)


func _chain() -> void:
	var game := MatchState.new()
	# Opposite scan orders, equal medical record IDs and equal positions.
	var first := _body(game, 43, 1)
	var a := _body(game, 71)
	var b := _body(game, 72)
	var second := _body(game, 43, 2)
	var battle = _start(game)
	a.downed = true
	b.downed = true
	a.being_healed = true
	b.being_healed = second
	first.heal_target = a
	second.heal_target = b
	for value in [0.1, 0.3]:
		first.heal_progress = value
		second.heal_progress = value
		_tick(battle, game)
	a.downed = false
	b.downed = false
	a.being_healed = false
	first.heal_target = null
	_tick(battle, game)
	# A stale action spanning a second down cannot earn another recovery.
	b.downed = true
	_tick(battle, game)
	_tick(battle, game)
	b.downed = false
	_tick(battle, game)
	second.heal_target = null
	b.downed = true
	b.being_healed = true
	first.heal_target = b
	for value in [0.0, 0.25]:
		first.heal_progress = value
		_tick(battle, game)
	b.downed = false
	b.being_healed = false
	first.heal_target = null
	_tick(battle, game)
	_finish(battle, game)
	_check(_rows.size() == 4, "Lost or duplicated a recovery")
	if _rows.size() != 4:
		return
	_unattributed(_rows[2], "previous episode")
	for i in [0, 1, 3]:
		var row: Dictionary = _rows[i]
		var helper: Dictionary = row.get("rescuer", {})
		_check(row.event == "soldier_recovered" and row.get("rescue_basis") == "observed" and
			row.victim.record == (71 if i == 0 else 72) and helper.get("force") == (2 if i == 1 else 1) and
			helper.get("record") == 43 and helper.get("category") == "soldier" and helper.get("unit") != row.unit,
			"Crossed patients, merged helpers or promoted an action to a confirmed save")


func _reject(mode: String) -> void:
	var game := MatchState.new()
	var patient := _body(game, 11)
	var helper := _body(game, 12)
	var other := _body(game, 13)
	if mode == "enemy":
		helper.team = 1
	var battle = _start(game)
	patient.downed = true
	patient.being_healed = true
	helper.heal_target = patient
	match mode:
		"drag":
			helper.heal_target = null
			helper.drag_target = patient
			patient.rescue_holder = helper
		"numeric": helper.heal_target = patient.get_instance_id()
		"inactive": patient.being_healed = false
		"ambiguous": other.heal_target = patient
	_tick(battle, game)
	helper.heal_progress = NAN if mode == "invalid_progress" else 0.5
	other.heal_progress = 0.5
	_tick(battle, game)
	helper.heal_target = null
	other.heal_target = null
	patient.being_healed = false
	match mode:
		"stopped": _tick(battle, game)
		"retarget": helper.heal_target = other
		"handoff": other.heal_target = patient
		"contradiction": patient.being_healed = other
		"reused": helper.record = {"id":14}
		"missing": game.soldiers.erase(helper)
		"downed": helper.downed = true
		"death": patient.dead = true
	patient.downed = false
	_tick(battle, game, 3.0 if mode == "stall" else (-0.25 if mode == "rewind" else 0.25))
	_finish(battle, game)
	_check(_rows.size() == 1, "Missing casualty in " + mode)
	if _rows.size() == 1:
		_unattributed(_rows[0], mode)
