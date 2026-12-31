extends RefCounted

const FLUSH_MS := 5000
const ANCHOR_SECONDS := 5.0
# One delayed 250 ms poll, bounded independently of a paused/stalled simulation.
const WRECK_GRACE_MS := 750
const WRECK_GRACE_S := 0.75

var _file: FileAccess
var _sink: Callable
var _dirty := false
var _next_flush := 0
var _now := 0
var _sim = null
var _arena := 0
var _names := false
var _members := {}
var _roster := []
var _owners := {}
var _units := {}
var _serial := 0
var _poll_id := 0
var _crew_ids := []
var _casualties := {}
var _wrecks := []
var _book: Node
var _cursor := 0
var _epoch := 0
var _unit_epoch := 0
var _tail := 0
var _journal_ready := false
var _probe
var _flight
var _rescue
var _equipment
var _pending_losses := []
var _impacts := {}
var _anchor_at = null
var _anchors = null
var _events := 0
var _deaths := 0
var _downs := 0
var _losses := 0
var _linked_deaths := 0
var _linked_hulls := 0


func begin(path: String, game: Node, state: Dictionary, names: bool, sink: Callable) -> void:
	_sink = sink
	if not path.is_empty():
		_file = FileAccess.open(path, FileAccess.WRITE)
	if _file == null:
		push_warning("battle_reports: cannot open the local battle record; continuing live capture")
	else:
		var script = load(get_script().resource_path.get_base_dir().path_join("veterans.gd"))
		if script != null and script.can_instantiate():
			_probe = script.new()
		var recorder = load(get_script().resource_path.get_base_dir().path_join("flight.gd"))
		if recorder != null and recorder.can_instantiate():
			_flight = recorder.new()
		var kit = load(get_script().resource_path.get_base_dir().path_join("equipment.gd"))
		if kit != null and kit.can_instantiate():
			_equipment = kit.new()
	var aid = load(get_script().resource_path.get_base_dir().path_join("rescue.gd"))
	if aid != null and aid.can_instantiate():
		_rescue = aid.new()
	_arena = game.get("arena").get_instance_id()
	_names = names
	_clock(game)
	_emit({"event":"begin", "schema":2, "started":Time.get_datetime_string_from_system(),
		"role":state.role, "local_seat":state.get("local_seat"), "names":names,
		"campaign":is_instance_valid(game.get("campaign")), "sides":state.get("sides")})


func same_arena(game: Node) -> bool:
	var arena = game.get("arena")
	return is_instance_valid(arena) and arena.get_instance_id() == _arena


func _clock(game: Node) -> void:
	_now = Time.get_ticks_msec()
	var t = game.get("sim_time")
	_sim = t if t is int or (t is float and is_finite(t)) else null


# Local probes never reach the live sink. Enrich existing rows without changing
# the dictionaries the sink sees (it can retain them past this poll).
func _local(row: Dictionary, extra = null) -> void:
	row.elapsed_ms = _now
	row.sim_time = _sim
	if _file != null:
		var data: Dictionary = row if extra == null else row.merged(extra, true)
		if _file.store_line(JSON.stringify(data, "", false)):
			_dirty = true
		else:
			_file.close()
			_file = null
			push_warning("battle_reports: local battle write failed; continuing live capture")


func _emit(row: Dictionary, extra = null) -> void:
	_local(row, extra)
	_sink.call(row)


# Member keys stay in memory. Only the window observes lobby names and seats.
func roster(game: Node, lobby, session, state: Dictionary) -> void:
	var local_seat: Array = state.get("local_seat", [])
	var sides: Array = state.get("sides", [])
	var counts = session.get("side_forces") if is_instance_valid(session) else null
	var places = session.get("seat_place") if is_instance_valid(session) else null
	var forces := []
	if counts is Array or counts is PackedInt32Array or counts is PackedInt64Array or counts is PackedByteArray:
		for n in counts:
			forces.append(_number(n))
	var people := []
	var owners := {}
	var consistent := true
	var link = lobby.get("link") if is_instance_valid(lobby) and lobby.has_method("in_lobby") and lobby.in_lobby() else null
	var members = null
	if is_instance_valid(link) and link.has_method("members_of") and lobby.has_method("seat_of") and lobby.get("lobby") != null:
		members = link.members_of(lobby.get("lobby"))
	var ready := members is Array or members is PackedInt64Array or members is PackedInt32Array or members is Dictionary
	if ready:
		for member in members:
			if not _members.has(member):
				_members[member] = _members.size() + 1
			var player := {"player":_members[member], "local":member == link.get("my_id")}
			if _names and link.has_method("name_of"):
				var text = link.name_of(member)
				if text is String:
					var display := _display_name(text, member)
					if not display.is_empty():
						player.nickname = display
			_seat(player, lobby, lobby.seat_of(member), places)
			if player.has("force"):
				var key := Vector2i(player.team, player.force)
				owners[key] = 0 if owners.has(key) else player.player
				if player.local and local_seat.size() == 2:
					consistent = local_seat == [player.team, player.force]
			people.append(player)
	var snapshot := [ready, people, forces, sides, local_seat, consistent]
	if snapshot == _roster:
		return
	_roster = snapshot
	# Seat order can be compacted, and several people can share a force.
	for key in owners:
		if not consistent or key.x >= sides.size() or key.x >= forces.size():
			owners[key] = 0
			continue
		var side: Dictionary = sides[key.x]
		if side.forces <= 1 or side.forces != forces[key.x] or key.y >= side.forces or key.y in side.get("ai_slots", []):
			owners[key] = 0
	for team in mini(sides.size(), forces.size()):
		if forces[team] != sides[team].forces:
			continue
		for slot in sides[team].get("ai_slots", []):
			var key := Vector2i(team, slot)
			if not owners.has(key):
				owners[key] = -1
	_owners = owners
	_clock(game)
	_emit({"event":"roster", "available":ready, "players":people, "session_forces":forces,
		"local_seat":local_seat, "sides":sides, "seat_conflict":not consistent})


func _seat(player: Dictionary, lobby, seat, places) -> void:
	if not (seat is String or seat is StringName):
		return
	var label := str(seat)
	if label.length() not in [2, 3] or label.left(1) not in ["w", "e"]:
		return
	var place := label.substr(1).to_int()
	if place < 1 or place > 63 or str(place) != label.substr(1):
		return
	player.seat = label
	player.team = 0 if label.left(1) == "w" else 1
	# A populated session map already accounts for empty seats and bots.
	# A seat absent from that map must not inherit the lobby's current ordinal.
	var slot := -1
	if places is Dictionary and not places.is_empty():
		slot = _number(places.get(label))
	elif lobby.has_method("force_of"):
		slot = _number(lobby.force_of(seat))
	if slot >= 0:
		player.force = slot


func _display_name(text: String, member) -> String:
	var s := text.strip_edges().replace("\r", " ").replace("\n", " ").replace("\t", " ").left(48)
	if s.contains(str(member)):
		return ""
	var digits := 0
	for i in s.length():
		var c := s.unicode_at(i)
		digits = digits + 1 if c >= 48 and c <= 57 else 0
		if digits >= 15:
			return ""
	return s


func _number(value) -> int:
	return value if value is int and value >= 0 and value <= 2147483647 else -1


func _record_id(obj) -> int:
	return _number(obj.get("id")) if obj is Dictionary or (typeof(obj) == TYPE_OBJECT and is_instance_valid(obj)) else -1


func _append_records(records) -> void:
	if records is Array:
		for rec in records:
			var rid := _record_id(rec)
			if rid >= 0 and not _crew_ids.has(rid):
				_crew_ids.append(rid)


func _crew(v, prior):
	_crew_ids.clear()
	var crew = v.get("crew")
	var heli = v.get("heli")
	if is_instance_valid(crew):
		_append_records(crew.get("records"))
	if is_instance_valid(heli):
		_append_records(heli.get("aircrew"))
	if prior != null and prior.crew == _crew_ids:
		return prior.crew
	# Never mutate an array already delivered to the sink.
	var ids := _crew_ids
	_crew_ids = []
	return ids


func _position(u) -> Array:
	if u is Node3D and u.is_inside_tree():
		var p: Vector3 = u.global_position
		if is_finite(p.x) and is_finite(p.z):
			return [snappedf(p.x, 0.1), snappedf(p.z, 0.1)]
	return []


func _actor(info: Dictionary) -> Dictionary:
	var result := {"unit":info.unit, "team":info.team, "force":info.force, "kind":info.kind,
		"category":"soldier" if info.crew == null else "vehicle",
		"affiliation":"ai" if info.owner == -1 else ("seat" if info.owner > 0 else "unknown")}
	if info.owner > 0:
		result.player = info.owner
	if info.record >= 0:
		result.record = info.record
	return result


# A shot contact is neither damage nor a kill. Keep only one unambiguous
# shooter per target between two consecutive samples, never across a revival.
func _fired(who, _from, _to, hit) -> void:
	if typeof(hit) != TYPE_OBJECT or not is_instance_valid(hit) or not is_instance_valid(who):
		return
	var target = _units.get(hit.get_instance_id())
	var shooter = _units.get(who.get_instance_id())
	if target == null or shooter == null or target.seen != _poll_id or shooter.seen != _poll_id or target.dead or target.downed or target.crew != null:
		return
	var prior = _impacts.get(target.unit)
	if prior == null:
		_impacts[target.unit] = {"source":shooter, "kind":shooter.kind, "at":Time.get_ticks_msec()}
	elif prior.source != null and prior.source.unit == shooter.unit:
		prior.at = Time.get_ticks_msec()
	else:
		prior.source = null


func _contact(target: Dictionary):
	var shot = _impacts.get(target.unit)
	if shot == null or shot.source == null or _now - shot.at > 750 or target.since >= _poll_id:
		return null
	var source: Dictionary = shot.source
	if source.seen != _poll_id or source.since >= _poll_id or source.kind != shot.kind or source.team < 0 or target.team < 0 or source.team == target.team:
		return null
	return _actor(source)


func _scan(units, vehicle: bool) -> void:
	if not units is Array:
		return
	for u in units:
		if not is_instance_valid(u):
			continue
		var key: int = u.get_instance_id()
		var prior = _units.get(key)
		var team := _number(u.get("team"))
		var force_id := _number(u.get("force"))
		var owner: int = _owners.get(Vector2i(team, force_id), 0)
		var cls = u if vehicle else u.get("cls")
		var kind := _number(cls.get("kind")) if is_instance_valid(cls) else -1
		var rid := -1 if vehicle else _record_id(u.get("record"))
		var crew = _crew(u, prior) if vehicle else null
		var hp = u.get("hp") if vehicle else null
		var dead: bool = u.get("dead") == true or ((hp is float or hp is int) and hp <= 0)
		var down: bool = not vehicle and not dead and u.get("downed") == true
		# A reused node or a gap starts a new observation, not a transition
		# from another body's casualty state. Crew can change on a live hull.
		var fresh: bool = prior == null or prior.seen != _poll_id - 1 or prior.team != team or (
			prior.force != force_id or prior.record != rid or (prior.crew != null) != vehicle or (prior.dead and not dead))
		if fresh:
			_serial += 1
			prior = {"unit":_serial, "dead":dead, "downed":down, "since":_poll_id}
			_units[key] = prior
			if not vehicle and not dead and u.has_signal("fired") and not u.is_connected("fired", _fired):
				u.connect("fired", _fired)
		elif prior.owner != owner or prior.crew != crew:
			if prior.owner != owner:
				prior.erase("equipment")
			prior.erase("down_credit")
			prior.since = _poll_id
		prior.seen = _poll_id
		var changed: bool = fresh or prior.owner != owner or prior.kind != kind or prior.crew != crew
		var new_epoch: bool = fresh or prior.epoch != _unit_epoch
		if new_epoch and not fresh:
			prior.erase("down_credit")
			prior.since = _poll_id
			prior.epoch = _unit_epoch
			prior.erase("equipment")
		if _equipment != null and not dead:
			_equipment.sample(u, prior, kind, crew, _poll_id, _local, _actor)
		# Some recorders assign the ID after spawn. Only accept explicit replay
		# fields, never the military, observation, network or Godot instance ID.
		var observed := _number(u.get("replay_id"))
		var replay := observed
		if _file != null and replay < 0:
			replay = _number(u.get("_replay_id"))
			if replay < 0 and u.has_meta("replay_id"):
				replay = _number(u.get_meta("replay_id"))
		var anchor: bool = _anchors != null and replay < 0 and not dead
		# net_cid is an observation, not a replay ID or proof of ownership.
		var cid := _number(u.get("net_cid")) if vehicle and _file != null else -1
		var position = null
		if changed or (_file != null and (new_epoch or replay != prior.replay or cid != prior.cid)):
			prior.merge({"team":team, "force":force_id, "owner":owner, "kind":kind, "record":rid,
				"crew":crew, "epoch":_unit_epoch, "replay":replay, "cid":cid}, true)
			var row := _actor(prior)
			row.event = "unit"
			row.dead = dead
			position = _position(u)
			row.xz = position
			var net_id := _number(u.get("net_id"))
			if net_id >= 0:
				row.net_id = net_id
			if observed >= 0:
				row.replay_id = observed
			if vehicle:
				row.crew_records = crew
			var extra := {}
			if _unit_epoch > 0:
				extra.epoch = _unit_epoch
			if replay >= 0 and observed < 0:
				extra.replay_id = replay
			if cid >= 0:
				extra.net_cid = cid
			if changed:
				_emit(row, extra if not extra.is_empty() else null)
			else:
				_local(row, extra)
		if anchor:
			if position == null:
				position = _position(u)
			if not position.is_empty():
				_anchors.append([prior.unit, position])
		if not vehicle and _rescue != null:
			_rescue.sample(u, prior, _poll_id, _sim)
		if vehicle and _file != null and not prior.dead:
			if _flight != null:
				_flight.sample(u, prior, hp, dead, _sim, _poll_id, _units, _local, _now)
			var tracked = u.get("tracks_dead")
			if not dead and tracked is bool:
				if prior.has("tracked") and prior.tracked != tracked:
					_local({"event":"track_change", "unit":prior.unit, "disabled":tracked})
				prior.tracked = tracked
		elif vehicle and prior.has("moving_wreck"):
			var wreck: Dictionary = prior.moving_wreck
			prior.erase("moving_wreck")
			if _sim != null and _sim > wreck.sim and _sim - wreck.sim <= WRECK_GRACE_S and u is Node3D and u.is_inside_tree():
				var p: Vector3 = u.global_position
				wreck.after = Vector2(p.x, p.z)
		if vehicle and not prior.dead and dead:
			_loss(u, prior)
		elif not vehicle and ((dead and not prior.dead) or prior.downed != down):
			_soldier_change(u, prior, down, dead)
		prior.dead = dead
		prior.downed = down


func _loss(v, info: Dictionary) -> void:
	_losses += 1
	var row := {"event":"vehicle_loss", "unit":info.unit, "victim":_actor(info), "xz":_position(v)}
	if not row.xz.is_empty() and info.team >= 0 and info.kind >= 0:
		var wreck := {"victim":row.victim, "xz":row.xz, "poll":_poll_id, "at":_now, "sim":_sim, "claims":0, "near":0}
		if info.has("air_pos") and _sim != null and _sim > info.air_time and _sim - info.air_time <= WRECK_GRACE_S:
			wreck.prev = info.air_pos
			wreck.start = info.air_time
			info.moving_wreck = wreck
		_wrecks.append(wreck)
	var by = v.get("hit_by")
	if is_instance_valid(by):
		# Observed only. A last hit can be stale or friendly.
		var hit := {"team":_number(by.get("team")), "force":_number(by.get("force")),
			"record":_record_id(by.get("record")), "hit_by_ms":_number(v.get("hit_by_ms"))}
		var known = _units.get(by.get_instance_id())
		if known != null and known.seen == _poll_id:
			hit.unit = known.unit
			hit.source = _actor(known)
		row.last_hit = hit
	# Flush after flight.prune: a shooter may be scanned after this victim.
	_pending_losses.append([row, info])


func _flush_losses() -> void:
	for pair in _pending_losses:
		var row: Dictionary = pair[0]
		var info: Dictionary = pair[1]
		if info.has("telemetry"):
			row.telemetry = info.telemetry
			info.erase("telemetry")
		var last = info.get("damage")
		if last != null:
			row.damage = {"before":last.hp_before, "after":last.hp_after}
			if last.has("hint") and last.hint.team != info.team:
				row.damage.hint = last.hint
			info.erase("damage")
		else:
			# A repair or sampling gap can revoke the previous hit. Absence of
			# this field in older captures did not carry that information.
			row.damage = null
		_emit(row)
	_pending_losses.clear()


func _soldier_change(u, info: Dictionary, down: bool, dead: bool) -> void:
	var event := "soldier_death" if dead else ("soldier_down" if down else "soldier_recovered")
	if dead:
		_deaths += 1
	elif down:
		_downs += 1
	else:
		info.erase("down_credit")
	_casualties[info.unit] = {"event":event, "unit":info.unit, "victim":_actor(info),
		"xz":_position(u), "was_downed":info.downed, "info":info}


# A native DOWN can precede death in the same tick or many ticks later, but
# must never survive recovery, a gap in observation, or a change of identity.
func _flush_casualties() -> void:
	for key in _casualties:
		var row: Dictionary = _casualties[key]
		var info: Dictionary = row.info
		row.erase("info")
		if row.event == "soldier_death":
			if info.get("down_credit") != null:
				row.preceding_down = info.down_credit
				_linked_deaths += 1
			info.erase("down_credit")
		if row.event != "soldier_recovered" and not row.was_downed and not row.has("preceding_down"):
			var shot = _contact(info)
			if shot != null:
				row.impact = shot
		_emit(row)
	_casualties.clear()
	_impacts.clear()


# Military IDs may be reused or shared with a crew. Resolve only a unique,
# currently observed body. The observation serial is not a military ID.
func _military(team: int, rid: int, crew_ok: bool):
	if team < 0 or rid < 0:
		return null
	var found = null
	for key in _units:
		var info: Dictionary = _units[key]
		if info.seen != _poll_id or info.team != team:
			continue
		if info.record != rid and not (crew_ok and info.crew != null and info.crew.has(rid)):
			continue
		if found != null:
			return null
		found = info
	return found


func _expire_wrecks() -> void:
	for i in range(_wrecks.size() - 1, -1, -1):
		var wreck: Dictionary = _wrecks[i]
		if wreck.claims != 0 or wreck.poll != _poll_id - 1 or _now - wreck.at > WRECK_GRACE_MS or (
				_sim == null or wreck.sim == null or _sim < wreck.sim or _sim - wreck.sim > WRECK_GRACE_S):
			_wrecks.remove_at(i)


# Only consecutive polls of the same helicopter bracket an estimate. A wreck
# may drift for one more poll; keep the exact initial loss coordinates intact.
func _on_path(wreck: Dictionary, row: Dictionary) -> bool:
	if not wreck.has("prev") or not row.has("native_time") or row.native_time < wreck.start:
		return false
	var point := Vector2(wreck.xz[0], wreck.xz[1])
	if row.native_time <= wreck.sim:
		point = wreck.prev.lerp(point, inverse_lerp(wreck.start, wreck.sim, row.native_time))
	elif wreck.has("after") and row.native_time <= _sim:
		point = point.lerp(wreck.after, inverse_lerp(wreck.sim, _sim, row.native_time))
	else:
		return false
	return point.distance_squared_to(Vector2(row.xz[0], row.xz[1])) <= 1.0


# Count every edge in the batch, including the edges of ambiguous entries.
# A match is safe only if the native row AND wreck each have one candidate.
func _claim_wreck(row: Dictionary) -> void:
	if not row.has("xz"):
		return
	var candidate = null
	var matches := 0
	var moving = null
	var nearby := 0
	for wreck in _wrecks:
		if wreck.victim.team != row.victim_team or wreck.victim.kind != row.victim_kind:
			continue
		# A late journal batch can contain an old wreck at exactly this spot.
		# Check both clocks before counting either a direct or a moving match.
		if _now - wreck.at > WRECK_GRACE_MS:
			continue
		if row.has("native_time"):
			if _sim == null or wreck.sim == null or absf(row.native_time - wreck.sim) > WRECK_GRACE_S or row.native_time > _sim + 0.05:
				continue
		# A previous-poll wreck still makes this location ambiguous when
		# native time is missing, even though it cannot be chosen on its own.
		# Observations are rounded to the nearest tenth of a metre.
		if absf(wreck.xz[0] - row.xz[0]) > 0.051 or absf(wreck.xz[1] - row.xz[1]) > 0.051:
			if _on_path(wreck, row):
				wreck.near += 1
				nearby += 1
				moving = wreck
			continue
		wreck.claims += 1
		matches += 1
		candidate = wreck
	if matches == 0 and nearby == 1:
		row._moving = moving
	if matches == 1 and (row.has("native_time") or candidate.poll == _poll_id):
		row._wreck = candidate


func _attribute(row: Dictionary, hull: bool, initial: bool) -> void:
	if initial:
		row.attribution = "preexisting"
		return
	var source = _military(row.source_team, row.source_record, true)
	var target = null
	if hull:
		var wreck = row.get("_wreck")
		row.erase("_wreck")
		if wreck != null and wreck.claims == 1:
			row.victim = wreck.victim
			if source != null and source.since > wreck.poll:
				source = null
	else:
		target = _military(row.victim_team, row.victim_record, false)
		if target != null:
			row.victim = _actor(target)
	if source != null:
		row.source = _actor(source)
	if row.source_team < 0 or row.victim_team < 0 or row.source_record < 0:
		row.attribution = "unknown"
	elif row.source_team == row.victim_team:
		row.attribution = "friendly"
	elif source == null:
		row.attribution = "unresolved_record"
	elif not hull and row.victim_record == row.source_record:
		row.attribution = "conflicting_record"
	else:
		row.attribution = "native"
		if hull:
			_linked_hulls += 1
	if not hull and target != null and _casualties.has(target.unit):
		var change: Dictionary = _casualties[target.unit]
		if change.event == "soldier_down" or (change.event == "soldier_death" and not change.was_downed):
			if source == null and row.attribution in ["unknown", "unresolved_record"] and _sim != null and row.has("native_time") and absf(_sim - row.native_time) <= 0.75:
				var shot = _contact(target)
				if shot != null and row.source_team in [-1, shot.team]:
					row.impact = shot
			if change.event == "soldier_death":
				_impacts.erase(target.unit)
			# Multiple downs in one sample cannot be disambiguated, even
			# when only one source could be resolved.
			if target.has("down_credit") or row.attribution != "native":
				target.down_credit = null
			else:
				target.down_credit = {"epoch":row.epoch, "index":row.index, "source":row.source}


# A clear and refill can fit between samples. Check the consumed boundary in
# O(1) without holding a game-owned entry or walking the entire journal.
func _boundary(entry) -> int:
	if not entry is Array:
		return hash(entry) if typeof(entry) in [TYPE_BOOL, TYPE_FLOAT, TYPE_INT] else typeof(entry)
	var mark: int = entry.size()
	for i in mini(32, entry.size()):
		var value = entry[i]
		var kind := typeof(value)
		mark = mark * 31 + kind
		if kind == TYPE_BOOL or kind == TYPE_FLOAT or kind == TYPE_INT:
			mark = mark * 31 + hash(value)
	return mark


func _rewound(entries: Array) -> bool:
	return _cursor > entries.size() or (_cursor > 0 and _boundary(entries[_cursor - 1]) != _tail)


func _aar(entries: Array, records, initial: bool) -> void:
	if _cursor == entries.size():
		return
	var batch := []
	while _cursor < entries.size():
		var e = entries[_cursor]
		_cursor += 1
		if not e is Array or e.is_empty() or e[0] not in [0, 2] or e.size() < (8 if e[0] == 2 else 9):
			if _file != null and _probe != null:
				batch.append({"event":"native_event", "epoch":_epoch, "index":_cursor - 1})
			continue
		var hull: bool = e[0] == 2
		var i := 6 if hull else 7
		var rid := _number(e[i])
		var row := {"event":"aar_hull" if hull else "aar_down", "epoch":_epoch, "index":_cursor - 1,
			"victim_team":_number(e[3]), "victim_kind":_number(e[2] if hull else e[6]),
			"source_record":rid, "source_team":_number(e[i + 1])}
		if e[1] is int or (e[1] is float and is_finite(e[1])):
			row.native_time = e[1]
		if hull and (e[4] is int or e[4] is float) and (e[5] is int or e[5] is float) and is_finite(e[4]) and is_finite(e[5]):
			row.xz = [e[4], e[5]]
			if not initial:
				_claim_wreck(row)
		if not hull:
			row.victim_record = _number(e[2])
		if rid >= 0 and records is Dictionary:
			var rec = records.get(rid)
			if rec == null:
				rec = records.get(str(rid))
			if typeof(rec) == TYPE_OBJECT and is_instance_valid(rec):
				row.source_role = _number(rec.get("role"))
		batch.append(row)
	_tail = _boundary(entries[_cursor - 1])
	for row in batch:
		var extra = _probe.describe(entries[row.index]) if _file != null and _probe != null else null
		if row.event == "native_event":
			_local(row, extra)
			continue
		# Share only the candidate serial, not coordinates or a confirmed victim.
		if row.has("_moving"):
			var moving: Dictionary = row._moving
			row.erase("_moving")
			if moving.near == 1 and moving.claims == 0:
				row.motion_candidate = moving.victim.unit
		if extra != null and row.has("xz") and (extra.values[4] == null or extra.values[5] == null):
			extra.xz = null
		_attribute(row, row.event == "aar_hull", initial)
		_events += 1
		_emit(row, extra)


func poll(game: Node) -> void:
	_sample(game, false)


func _sample(game: Node, final: bool) -> void:
	_poll_id += 1
	var book: Node = game.get_node_or_null("VeteranBook") if game != null else _book
	if game != null:
		_clock(game)
		if not _wrecks.is_empty():
			_expire_wrecks()
	else:
		_wrecks.clear()
	var entries = book.get("aar") if is_instance_valid(book) else null
	var records = book.get("aar_recs") if is_instance_valid(book) else null
	var available: bool = entries is Array or records is Dictionary or records is Array
	var initial: bool = available and (not is_instance_valid(_book) or _book != book or (entries is Array and _rewound(entries)))
	if initial:
		_book = book
		_cursor = 0
		_journal_ready = false
		_epoch += 1
		_wrecks.clear()
	_unit_epoch = _epoch if available else 0
	if game != null:
		if _file != null and _sim != null and (_anchor_at == null or _sim >= _anchor_at + ANCHOR_SECONDS):
			_anchor_at = _sim
			_anchors = []
		_scan(game.get("soldiers"), false)
		_scan(game.get("vehicles"), true)
		if _flight != null:
			_flight.prune(_poll_id)
		_flush_losses()
		if _rescue != null:
			_rescue.finish_poll(_units, _casualties, _poll_id, _sim, _actor)
		if _anchors != null:
			if not _anchors.is_empty():
				_local({"event":"anchors", "positions":_anchors})
			_anchors = null
	# Some builds expose personnel before the journal. Existing rows cannot
	# be credited to the bodies present when the journal first becomes visible.
	var first_entries: bool = entries is Array and not _journal_ready
	if first_entries:
		_journal_ready = true
		_emit({"event":"book", "epoch":_epoch, "initial_size":entries.size()})
	var changed: bool = entries is Array and _cursor < entries.size()
	if changed:
		_aar(entries, records, first_entries)
	if _file != null and _probe != null and available:
		_probe.sample(records, _epoch, _now, changed, final, _local)
	_flush_casualties()
	if _file != null and _dirty and _now >= _next_flush:
		_file.flush()
		_dirty = false
		_next_flush = _now + FLUSH_MS


func finish(game: Node, reason: String) -> void:
	if is_instance_valid(game) and same_arena(game):
		_sample(game, true)
	else:
		_now = Time.get_ticks_msec()
		# Teardown can remove the arena before its book. Do not sample a new
		# arena's units or reuse stale bodies to attribute the last entries.
		if is_instance_valid(_book) and (not is_instance_valid(game) or not is_instance_valid(game.get("arena"))):
			_sample(null, true)
	for id in _units:
		var body = instance_from_id(id)
		if is_instance_valid(body) and body.has_signal("fired") and body.is_connected("fired", _fired):
			body.disconnect("fired", _fired)
	_emit({"event":"end", "reason":reason, "observed_units":_serial, "aar_available":_journal_ready,
		"aar_events":_events, "vehicle_losses":_losses, "soldier_downs":_downs, "soldier_deaths":_deaths,
		"deaths_with_native_down":_linked_deaths, "native_hulls_with_source":_linked_hulls})
	if _file != null:
		_file.close()
		_file = null
