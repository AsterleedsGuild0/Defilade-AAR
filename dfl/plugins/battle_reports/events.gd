extends RefCounted

# Project both outgoing and incoming events. Evidence stays separate from credit;
# never copy raw actors, hit snapshots, coordinates, trajectories or peer data.
const EVENTS := ["begin", "occupancy", "aar_down", "aar_hull", "vehicle_loss", "soldier_death", "soldier_recovered", "end"]
const CREDITS := ["native", "unknown", "preexisting", "unresolved_record", "conflicting_record", "friendly"]

static func _finite(n) -> bool:
	return (n is int or n is float) and is_finite(n)

static func _number(n) -> bool:
	return _finite(n) and n >= -1 and n <= 2147483647

static func _int_field(n) -> bool:
	return _number(n) and int(n) == n

static func _ids(from: Dictionary, to: Dictionary, fields: Array) -> bool:
	for key in fields:
		if not _int_field(from.get(key)):
			return false
		to[key] = int(from[key])
	return true

static func _actor(data) -> Dictionary:
	var actor := {}
	if not data is Dictionary or not _ids(data, actor, ["unit", "team", "force", "kind"]):
		return {}
	if data.get("category") not in ["soldier", "vehicle"] or actor.unit <= 0:
		return {}
	actor.category = data.category
	var affiliation = data.get("affiliation")
	actor.affiliation = "ai" if affiliation is String and affiliation == "ai" else "unknown"
	if _int_field(data.get("record")):
		actor.record = int(data.record)
	return actor

static func _known_team(team: int) -> bool:
	return team >= 0 and team < 32

static func _enemy(data, team: int, unit: int) -> Dictionary:
	var actor := _actor(data)
	if actor.is_empty() or not _known_team(team) or not _known_team(actor.team):
		return {}
	if actor.unit == unit or actor.team == team:
		return {}
	return actor

static func _rescue(raw: Dictionary, row: Dictionary) -> void:
	if raw.get("rescue_basis") not in ["explicit", "observed"] or row.victim.category != "soldier":
		return
	var rescuer := _actor(raw.get("rescuer"))
	if rescuer.is_empty() or rescuer.category != "soldier" or rescuer.unit == row.unit:
		return
	if _known_team(rescuer.team) and rescuer.team == row.victim.team:
		row.rescuer = rescuer
		row.rescue_basis = raw.rescue_basis

static func _loss(raw: Dictionary, row: Dictionary) -> void:
	var telemetry = raw.get("telemetry")
	if telemetry is Dictionary:
		var duration = telemetry.get("duration")
		var travel = telemetry.get("travel")
		var climb = telemetry.get("climb")
		if (_finite(duration) and duration >= 0 and duration <= 6
				and _finite(travel) and travel >= 0 and travel <= 10000
				and _finite(climb) and climb >= -10000 and climb <= 10000):
			row.telemetry = {"duration":duration, "travel":travel, "climb":climb}
	var damage = raw.get("damage")
	if not damage is Dictionary:
		return
	var before = damage.get("before")
	var after = damage.get("after")
	if not _finite(before) or not _finite(after) or before <= after:
		return
	row.damage = {"before":before, "after":after}
	if damage.has("hint") and row.sim_time >= 0:
		var hint := _enemy(damage.hint, row.victim.team, row.unit)
		if not hint.is_empty():
			row.damage.hint = hint

static func _aar_evidence(raw: Dictionary, row: Dictionary) -> void:
	var hull: bool = row.event == "aar_hull"
	if hull and not row.has("victim"):
		var candidate = raw.get("motion_candidate")
		# The loss can be one poll before the journal, and the native impact
		# one poll before the loss. Legacy rows may omit the native clock.
		var timed: bool = not raw.has("native_time") or (row.has("native_time") and row.native_time >= 0
			and row.native_time <= row.sim_time and row.sim_time - row.native_time <= 1.5)
		if (_int_field(candidate) and candidate > 0 and timed and row.sim_time >= 0
				and _known_team(row.victim_team) and row.victim_kind >= 0 and row.attribution != "preexisting"
				and (not row.has("source") or row.source.unit != candidate)):
			row.motion_candidate = int(candidate)
	if not raw.has("impact") or row.has("source") or row.attribution not in ["unknown", "unresolved_record"]:
		return
	var unit: int = row.get("motion_candidate", 0)
	if row.has("victim"):
		if row.victim.team != row.victim_team or row.victim.category != ("vehicle" if hull else "soldier"):
			return
		unit = row.victim.unit
	var impact := _enemy(raw.impact, row.victim_team, unit)
	if not impact.is_empty() and (row.source_team < 0 or row.source_team == impact.team):
		row.impact = impact

static func _begin(raw: Dictionary, row: Dictionary) -> bool:
	var start = raw.get("started")
	if raw.get("role") != "host" or raw.get("schema") != 2 or not start is String or start.length() != 19:
		return false
	for i in start.length():
		if start[i] not in "0123456789-T:":
			return false
	row.merge({"role":"host", "schema":2, "started":start, "sides":[]})
	return _layout(raw, row)

static func _layout(raw: Dictionary, row: Dictionary) -> bool:
	var sides = raw.get("sides", [])
	if sides == null:
		return true
	if not sides is Array or sides.size() > 32:
		return false
	for side in sides:
		if not side is Dictionary or not _int_field(side.get("forces")) or side.forces < 0 or side.forces > 63:
			return false
		var clean := {"forces":int(side.forces)}
		if side.has("ai_slots"):
			if not side.ai_slots is Array or side.ai_slots.size() > side.forces:
				return false
			clean.ai_slots = []
			for slot in side.ai_slots:
				if not _int_field(slot) or slot < 0 or slot >= side.forces:
					return false
				clean.ai_slots.append(int(slot))
		if side.has("player_slots"):
			if not side.player_slots is Array or side.player_slots.size() > 128:
				return false
			clean.player_slots = []
			for slot in side.player_slots:
				if not _int_field(slot) or slot < 0 or slot >= side.forces:
					return false
				clean.player_slots.append(int(slot))
		row.sides.append(clean)
	return true

static func project(raw: Dictionary) -> Dictionary:
	if raw.get("event") not in EVENTS or not _number(raw.get("sim_time")):
		return {}
	var row := {"event":raw.event, "sim_time":raw.sim_time}
	match raw.event:
		"begin":
			if not _begin(raw, row):
				return {}
		"occupancy":
			row.sides = []
			if not _layout(raw, row) or row.sides.is_empty():
				return {}
		"end":
			row.reason = "ended" if raw.get("reason") == "ended" else "interrupted"
		"aar_hull", "aar_down":
			if not _ids(raw, row, ["epoch", "index", "source_record", "source_team", "victim_team", "victim_kind"]) or raw.get("attribution") not in CREDITS:
				return {}
			row.attribution = raw.attribution
			if _number(raw.get("native_time")):
				row.native_time = raw.native_time
			for field in ["source_role", "victim_record"]:
				if _int_field(raw.get(field)):
					row[field] = int(raw[field])
			for key in ["source", "victim"]:
				if raw.has(key):
					row[key] = _actor(raw[key])
					if row[key].is_empty():
						return {}
			_aar_evidence(raw, row)
		_:
			row.victim = _actor(raw.get("victim"))
			if row.victim.is_empty() or row.victim.unit != raw.get("unit"):
				return {}
			row.unit = row.victim.unit
			if raw.event != "vehicle_loss":
				row.was_downed = raw.get("was_downed") == true
			var prev = raw.get("preceding_down")
			if raw.event == "soldier_death" and prev is Dictionary:
				var ref := {"source":_actor(prev.get("source"))}
				if ref.source.is_empty() or not _ids(prev, ref, ["epoch", "index"]):
					return {}
				row.preceding_down = ref
			elif raw.event == "soldier_death" and row.victim.category == "soldier" and raw.has("impact") and not raw.has("source"):
				var impact := _enemy(raw.impact, row.victim.team, row.unit)
				if not impact.is_empty():
					row.impact = impact
			elif raw.event == "soldier_recovered":
				_rescue(raw, row)
			elif raw.event == "vehicle_loss" and row.victim.category == "vehicle":
				_loss(raw, row)
	return row
