extends RefCounted

const HISTORY_S := 6.0
# Keep both ends of six seconds at 10 Hz, plus the latest live fix. The
# simulation may advance much less than 250 ms per wall-clock poll.
const STEP_S := 0.1
const CAPACITY := 62
const HIT_WINDOW_MS := 750
const HIT_WINDOW_S := 0.75

# Only helicopters need a ring. Reuse the slots while airborne and order the
# retained observations once, on loss. A paused clock replaces its last point.
class Trail:
	var slots := []
	var head := 0
	var count := 0

	func _init() -> void:
		slots.resize(CAPACITY)

	func observe(v, sim, hp) -> void:
		while count > 0 and sim - slots[head][0] > HISTORY_S + 0.000001:
			head = (head + 1) % CAPACITY
			count -= 1
		if not v is Node3D or not v.is_inside_tree():
			return
		var p: Vector3 = v.global_position
		if not p.is_finite():
			return
		if count > 0:
			var latest: Array = slots[(head + count - 1) % CAPACITY]
			# A provisional fix can move every poll without displacing history.
			if latest[0] == sim or (count > 1 and latest[0] - slots[(head + count - 2) % CAPACITY][0] < STEP_S - 0.000001):
				count -= 1
		var index := (head + count) % CAPACITY
		if slots[index] == null:
			slots[index] = [sim, p.x, p.y, p.z, hp]
		else:
			var point: Array = slots[index]
			point[0] = sim
			point[1] = p.x
			point[2] = p.y
			point[3] = p.z
			point[4] = hp
		if count == CAPACITY:
			head = (head + 1) % CAPACITY
		else:
			count += 1

	func samples() -> Array:
		var result := []
		for i in count:
			result.append(slots[(head + i) % CAPACITY])
		return result


class Hull:
	var poll := -1
	var epoch: int
	var kind: int
	var at: int
	var stamp := -1
	var hp = null
	var sim = null
	var trail: Trail
	var last_damage
	var damage_time
	var damage_at: int


var _hulls := {}
var _expired := []
var _pending_hits := []


# Last hit is a clue only, never a kill or even proof of what caused this
# decrease. Resolve after both lists have been scanned, irrespective of order.
func _hint(row: Dictionary, by, poll: int, units: Dictionary) -> void:
	if typeof(by) != TYPE_OBJECT or not is_instance_valid(by):
		return
	var known = units.get(by.get_instance_id())
	if known == null or known.seen != poll or known.since >= poll or known.unit == row.unit:
		return
	var actor := {"unit":known.unit, "team":known.team, "force":known.force, "kind":known.kind,
		"category":"soldier" if known.crew == null else "vehicle",
		"affiliation":"ai" if known.owner == -1 else ("seat" if known.owner > 0 else "unknown")}
	if known.owner > 0:
		actor.player = known.owner
	if known.record >= 0:
		actor.record = known.record
	row.hint = actor


func sample(v, info: Dictionary, hp, dead: bool, sim, poll: int, units: Dictionary, emit: Callable, at: int = -1) -> void:
	var unit: int = info.unit
	var hull: Hull = _hulls.get(unit)
	if hull != null and hull.poll == poll:
		return
	if hull != null and (hull.poll != poll - 1 or hull.epoch != info.epoch or hull.kind != info.kind or (
			sim != null and hull.sim != null and (sim < hull.sim or sim - hull.sim > HISTORY_S))):
		hull = null
	if hull == null:
		if dead:
			_hulls.erase(unit)
			return
		hull = Hull.new()
		hull.epoch = info.epoch
		hull.kind = info.kind
		_hulls[unit] = hull
	if not (hp is int or (hp is float and is_finite(hp))):
		hp = null
	if at < 0:
		at = Time.get_ticks_msec()
	if hull.last_damage != null and (sim == null or hp == null or (hull.hp != null and hp > hull.hp)):
		hull.last_damage = null
	var stamp = v.get("hit_by_ms")
	if not stamp is int or stamp <= 0 or stamp > 2147483647:
		stamp = -1
	if hp != null and hull.hp != null and hp < hull.hp:
		var row := {"event":"vehicle_hit", "unit":unit, "hp_before":hull.hp, "hp_after":hp}
		if stamp > 0:
			row.hit_by_ms = stamp
		hull.last_damage = row
		hull.damage_time = sim
		hull.damage_at = at
		# Never infer a clock offset. A stale, repeated or incomparable
		# timestamp can be recorded, but cannot identify a source.
		if (stamp > hull.stamp and stamp >= hull.at and stamp <= at and at - hull.at <= HIT_WINDOW_MS
				and info.since < poll and (sim == null or hull.sim == null or sim - hull.sim <= HIT_WINDOW_S)):
			_pending_hits.append([row, v.get("hit_by"), units, emit])
		else:
			emit.call(row)
	if sim == null:
		hull.trail = null
	elif dead and hull.trail != null:
		# Preserve the last live point before the terminal sample reuses a slot.
		if hull.trail.count > 0 and at >= hull.at and at - hull.at <= HIT_WINDOW_MS:
			var p: Array = hull.trail.slots[(hull.trail.head + hull.trail.count - 1) % CAPACITY]
			if p[0] == hull.sim:
				info.air_pos = Vector2(p[1], p[3])
				info.air_time = p[0]
		hull.trail.observe(v, sim, hp)
		if hull.trail.count > 0:
			var samples := hull.trail.samples()
			emit.call({"event":"flight_recorder", "unit":unit, "samples":samples})
			var first: Array = samples[0]
			var last: Array = samples.back()
			if last[0] > first[0]:
				info.telemetry = {"duration":minf(HISTORY_S, last[0] - first[0]),
					"travel":Vector2(last[1] - first[1], last[3] - first[3]).length(), "climb":last[2] - first[2]}
	elif not dead:
		var heli = v.get("heli")
		if typeof(heli) == TYPE_OBJECT and is_instance_valid(heli):
			if hull.trail == null:
				hull.trail = Trail.new()
			hull.trail.observe(v, sim, hp)
		else:
			hull.trail = null
	if dead:
		var last = hull.last_damage
		if (last != null and sim != null and hull.damage_time != null and sim >= hull.damage_time
				and sim - hull.damage_time <= HIT_WINDOW_S and at >= hull.damage_at and at - hull.damage_at <= HIT_WINDOW_MS):
			# A fresh HP drop can still carry an older impact during a pause.
			if last.has("hint") and at - last.hit_by_ms > HIT_WINDOW_MS:
				info.damage = {"hp_before":last.hp_before, "hp_after":last.hp_after}
			else:
				info.damage = last
		_hulls.erase(unit)
		return
	hull.poll = poll
	hull.at = at
	hull.stamp = stamp
	hull.hp = hp
	hull.sim = sim


func prune(poll: int) -> void:
	for hit in _pending_hits:
		_hint(hit[0], hit[1], poll, hit[2])
		hit[3].call(hit[0])
	_pending_hits.clear()
	for unit in _hulls:
		if _hulls[unit].poll != poll:
			_expired.append(unit)
	for unit in _expired:
		_hulls.erase(unit)
	_expired.clear()
