extends SceneTree

const Events = preload("../dfl/plugins/battle_reports/events.gd")

var failures := 0


func _check(ok: bool, message: String) -> void:
	if not ok:
		failures += 1
		push_error(message)


func _actor(unit: int, team: int, category := "soldier") -> Dictionary:
	return {"unit":unit, "team":team, "force":0, "kind":4, "category":category,
		"affiliation":"seat", "player":99, "nickname":"private", "xz":[1, 2], "net_cid":123}


func _change(event: String) -> Dictionary:
	return {"event":event, "sim_time":10.5, "unit":1, "was_downed":true,
		"victim":_actor(1, 0, "vehicle" if event == "vehicle_loss" else "soldier")}


func _aar(event: String) -> Dictionary:
	return {"event":event, "sim_time":10.5, "epoch":1, "index":5, "source_record":-1,
		"source_team":-1, "victim_team":0, "victim_kind":4, "attribution":"unknown"}


func _through(raw: Dictionary) -> Dictionary:
	var sent := Events.project(raw)
	var text := JSON.stringify(sent)
	var received := Events.project(JSON.parse_string(text))
	_check(not received.is_empty() and JSON.parse_string(JSON.stringify(received)) == JSON.parse_string(text),
		"event lost or changed after JSON projection: " + raw.event)
	for key in ["player", "nickname", "xz", "net_cid", "path", "steam_id", "last_hit"]:
		_check(not text.contains('"' + key + '"'), "private field sent: " + key)
	return received


func _recovery() -> void:
	var raw := _change("soldier_recovered")
	var legacy := _through(raw)
	raw.rescuer = _actor(2, 0)
	raw.impact = _actor(3, 1)
	_check(_through(raw) == legacy, "rescuer without basis or unrelated impact survived")
	for basis in ["explicit", "observed"]:
		raw.rescue_basis = basis
		var row := _through(raw)
		_check(row.get("rescue_basis") == basis and row.get("rescuer", {}).get("unit") == 2
			and row.rescuer.affiliation == "unknown", "rescue evidence lost or seat leaked")
	raw.rescue_basis = "nearby"
	_check(_through(raw) == legacy, "unrecognized rescue basis survived")
	raw.rescue_basis = "explicit"
	for actor in [null, {}, _actor(1, 0), _actor(2, 1), _actor(2, 0, "vehicle"), _actor(2, -1)]:
		raw.rescuer = actor
		_check(_through(raw) == legacy, "invalid rescue changed recovery")
	raw.victim.team = -1
	raw.rescuer = _actor(2, -1)
	_check(not _through(raw).has("rescuer"), "two unknown teams treated as allies")


func _motion() -> void:
	var raw := _aar("aar_hull")
	var legacy := _through(raw)
	for candidate in [0, -1, 2.5, 2147483648, "2", true, {"unit":2}]:
		raw.motion_candidate = candidate
		_check(_through(raw) == legacy, "invalid motion candidate changed hull")
	raw.motion_candidate = 2.0
	var row := _through(raw)
	_check(row.get("motion_candidate") is int and row.motion_candidate == 2 and not row.has("victim"),
		"candidate lost or promoted to victim")
	raw.victim = _actor(1, 0, "vehicle")
	row = _through(raw)
	_check(row.has("victim") and not row.has("motion_candidate"), "candidate competed with confirmed victim")
	raw.erase("victim")
	raw.impact = _actor(2, 1)
	_check(not _through(raw).has("impact"), "candidate was also the enemy impact")
	raw.impact = _actor(3, 1)
	row = _through(raw)
	_check(row.has("impact") and row.has("motion_candidate") and not row.has("victim"),
		"independent hints changed an unresolved victim")
	raw.event = "aar_down"
	_check(not _through(raw).has("motion_candidate"), "motion candidate attached to soldier")


func _loss() -> void:
	var raw := _change("vehicle_loss")
	raw.telemetry = {"duration":6, "travel":10000, "climb":-10000, "path":[[0, 2, 3]]}
	raw.damage = {"before":10.5, "after":-3, "hint":_actor(2, 1), "steam_id":"private"}
	raw.last_hit = raw.damage.hint
	raw.impact = raw.damage.hint
	var row := _through(raw)
	_check(row.get("telemetry") == {"duration":6.0, "travel":10000.0, "climb":-10000.0}
		and row.get("damage", {}).get("hint", {}).get("unit") == 2 and not row.has("impact"),
		"valid vehicle evidence lost or promoted")
	for actor in [null, _actor(1, 1), _actor(2, 0), _actor(2, -1), _actor(2, 32), {"team":1}]:
		raw.damage.hint = actor
		_check(_through(raw).get("damage") == {"before":10.5, "after":-3.0}, "invalid hint affected HP evidence")
	for pair in [[6.1, 0, 0], [-1, 0, 0], [1, -1, 0], [1, 10001, 0], [1, 0, -10001], [1, 0, 10001], [1, null, 0]]:
		raw.telemetry = {"duration":pair[0], "travel":pair[1], "climb":pair[2]}
		row = _through(raw)
		_check(not row.has("telemetry") and row.has("damage"), "invalid telemetry affected damage")
	raw.telemetry = {"duration":0, "travel":0, "climb":10000}
	for damage in [{}, {"before":1, "after":1}, {"before":-2, "after":1}, {"before":"9", "after":0}]:
		raw.damage = damage
		row = _through(raw)
		_check(not row.has("damage") and row.has("telemetry"), "invalid damage affected telemetry")
	for n in [INF, -INF, NAN]:
		raw.damage = {"before":n, "after":0}
		raw.telemetry.climb = n
		row = Events.project(raw)
		_check(row.has("victim") and not row.has("damage") and not row.has("telemetry"), "nonfinite evidence survived")


func _impact() -> void:
	for event in ["soldier_death", "aar_down", "aar_hull"]:
		var raw := _change(event) if event == "soldier_death" else _aar(event)
		raw.victim = _actor(1, 0, "vehicle" if event == "aar_hull" else "soldier")
		var legacy := _through(raw)
		for actor in [_actor(1, 1), _actor(2, -1), _actor(2, 0), _actor(2, 1, "other"), {}]:
			raw.impact = actor
			_check(_through(raw) == legacy, "invalid impact changed " + event)
		raw.impact = _actor(3, 1, "vehicle")
		var row := _through(raw)
		_check(row.get("impact", {}).get("unit") == 3, "missing enemy impact on " + event)
		row.erase("impact")
		_check(row == legacy, "impact changed attribution on " + event)
		if event == "soldier_death":
			raw.preceding_down = {"epoch":1, "index":3, "source":_actor(4, 1)}
			row = _through(raw)
			_check(row.has("preceding_down") and not row.has("impact"), "impact competed with preceding down")
			continue
		raw.source_record = 4
		raw.attribution = "unresolved_record"
		raw.source_team = 1
		_check(_through(raw).has("impact"), "unresolved source hid matching impact")
		raw.source_team = 2
		_check(not _through(raw).has("impact"), "impact contradicted known team")
		raw.source_team = 1
		for credit in ["native", "friendly", "conflicting_record", "preexisting"]:
			raw.attribution = credit
			_check(not _through(raw).has("impact"), "impact survived " + credit)
		raw.attribution = "unknown"
		raw.source = _actor(4, 1)
		row = _through(raw)
		_check(row.has("source") and not row.has("impact"), "impact competed with known source")


func _initialize() -> void:
	_recovery()
	_motion()
	_loss()
	_impact()
	print("evidence cases: %d failures" % failures)
	quit(1 if failures else 0)
