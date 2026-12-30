extends RefCounted

# The current soldier script exposes handling states and salvage actions. Other
# builds may declare a numeric weapon field. Never substitute cls.kind, an ammo
# count, a model name or the last shot for an equipped weapon.
const WEAPONS := ["weapon", "weapon_id", "weapon_kind", "weapon_type", "equipped_weapon",
	"current_weapon", "primary_weapon", "secondary_weapon", "gun_kind", "rifle_kind"]
const HANDLING := ["rifle_down", "pistol_out", "_rpg_in_hand"]
const SALVAGE := ["salvage_cls", "salvage_mags", "salvage_nades"]

var _layouts := {}


func _layout(u: Object) -> Dictionary:
	var script = u.get_script()
	if _layouts.has(script):
		return _layouts[script]
	var fields := {}
	for prop in u.get_property_list():
		if not (prop.usage & PROPERTY_USAGE_SCRIPT_VARIABLE):
			continue
		var field := str(prop.name)
		if field in WEAPONS and prop.type in [TYPE_NIL, TYPE_INT]:
			fields[field] = "weapon_change"
		elif prop.type in [TYPE_NIL, TYPE_BOOL]:
			if field in HANDLING:
				fields[field] = "weapon_state"
			elif field == "salvaging":
				fields[field] = "salvage"
	_layouts[script] = fields
	return fields


static func _code(value) -> bool:
	return value is int and value >= 0 and value <= 65535


# Observe the action, not its outcome. A class on the salvage target isn't
# evidence that it was taken, even when the soldier changes class in this poll.
func _salvage(row: Dictionary, u: Object) -> void:
	for field in SALVAGE:
		var value = u.get(field)
		if _code(value):
			row[field] = value
		elif field == "salvage_cls" and typeof(value) == TYPE_OBJECT and is_instance_valid(value):
			var kind = value.get("kind")
			if _code(kind):
				row.salvage_cls_kind = kind
	var source = u.get("salvage_from")
	if typeof(source) != TYPE_OBJECT or not is_instance_valid(source) or source == u:
		return
	var record = source.get("record")
	if not record is Dictionary and (typeof(record) != TYPE_OBJECT or not is_instance_valid(record)):
		return
	var rid = record.get("id")
	var team = source.get("team")
	if rid is int and rid >= 0 and rid <= 2147483647 and _code(team):
		row.source_record = rid
		row.source_team = team


# battle._crew drops invalid records. A temporarily unreadable occupant must
# not turn into a departure followed by another boarding.
static func _complete(records: Array) -> bool:
	for rec in records:
		if not rec is Dictionary and (typeof(rec) != TYPE_OBJECT or not is_instance_valid(rec)):
			return false
		var rid = rec.get("id")
		if not rid is int or rid < 0 or rid > 2147483647:
			return false
	return true


# A missing crew component is not an empty roster. Check the same two feeds
# used by battle._crew; changing their availability breaks the comparison.
func _roster(v: Object) -> int:
	var crew = v.get("crew")
	var heli = v.get("heli")
	var mask := 0
	var ground = crew.get("records") if is_instance_valid(crew) else null
	var air = heli.get("aircrew") if is_instance_valid(heli) else null
	if ground is Array:
		if not _complete(ground):
			return 0
		mask |= 1
	if air is Array:
		if not _complete(air):
			return 0
		mask |= 2
	return mask


func _event(name: String, info: Dictionary, kind: int, poll: int, actor: Callable) -> Dictionary:
	var who: Dictionary = actor.call(info)
	who.kind = kind
	var row := {"event":name, "poll":poll}
	if info.epoch > 0:
		row.epoch = info.epoch
	if info.crew == null:
		row.actor = who
	else:
		row.vehicle = who
	return row


# Called before battle merges the new kind/crew. The observation dictionary is
# replaced on reuse and its equipment baseline cleared on journal reset.
func sample(u, info: Dictionary, kind: int, crew, poll: int, emit: Callable, actor: Callable) -> void:
	var state = info.get("equipment")
	var continuous: bool = state != null and state.poll == poll - 1
	if not continuous:
		state = {}
		info.equipment = state
	state.poll = poll
	if crew != null:
		var feeds := _roster(u)
		var comparable: bool = continuous and feeds != 0 and state.feeds == feeds
		state.feeds = feeds
		if not comparable or kind < 0 or info.kind != kind or info.crew == crew:
			return
		# battle._crew already de-duplicates IDs. Seat order is not a role.
		for rid in info.crew:
			if not crew.has(rid):
				var leave := _event("crew_exit", info, kind, poll, actor)
				leave.record = rid
				emit.call(leave)
		for rid in crew:
			if not info.crew.has(rid):
				var enter := _event("crew_enter", info, kind, poll, actor)
				enter.record = rid
				emit.call(enter)
		return
	var fields := _layout(u)
	if not continuous:
		state.fields = fields
	elif not is_same(state.fields, fields):
		info.equipment = {"poll":poll, "fields":fields}
		state = info.equipment
		continuous = false
	if continuous and info.kind >= 0 and kind >= 0 and info.kind != kind:
		var role := _event("role_change", info, kind, poll, actor)
		role.from = info.kind
		role.to = kind
		emit.call(role)
	for field in fields:
		var value = u.get(field)
		var event: String = fields[field]
		if not (_code(value) if event == "weapon_change" else value is bool):
			state.erase(field)
			continue
		var before = state.get(field)
		if before == value:
			continue
		state[field] = value
		if before == null:
			continue
		var row := _event(event, info, kind, poll, actor)
		if event == "salvage":
			row.active = value
			_salvage(row, u)
		else:
			row.field = field
			row.from = before
			row.to = value
		emit.call(row)
