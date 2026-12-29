extends RefCounted

# AAR layout is version dependent. Keep the positional evidence, never strings,
# object IDs, nested data or unbounded numbers from an unrecognised event.
const MAX_SLOTS := 32
const MAX_FIELDS := 256
const SCAN_MS := 5000
const ACTIVE_MS := 1000
const LABELS := {"name":"name", "soldier_name":"name", "full_name":"name",
	"nickname":"nickname", "nick":"nickname", "callsign":"nickname", "rank":"rank", "rank_name":"rank"}
const STATS := ["role", "downs", "kills", "hulls", "wounds", "revives", "rescues", "saves",
	"promotions", "promoted", "rescued", "revived", "wounded", "dead"]

var _epoch := 0
var _last_scan := 0
var _pending := false
var _profiles := {}
var _scratch := {}
var _layouts := {}
var _fields := {}
var _new_fields := {}
var _identifier := RegEx.create_from_string("\\A(?!.*[0-9]{7})[A-Za-z_][A-Za-z0-9_]*\\z")
var _label := RegEx.create_from_string("\\A[\\p{L}\\p{M}0-9 .'’·-]+\\z")


static func _numeric(value) -> bool:
	return (value is int or value is float) and value >= -2147483647 and value <= 2147483647


func describe(entry) -> Dictionary:
	var data := {"native_type":null, "container":type_string(typeof(entry)), "size":0, "shape":[], "values":[]}
	if not (entry is Array or entry is PackedInt32Array or entry is PackedInt64Array or
			entry is PackedFloat32Array or entry is PackedFloat64Array or entry is PackedByteArray):
		return data
	data["size"] = entry.size()
	for i in mini(entry.size(), MAX_SLOTS):
		var value = entry[i]
		data.shape.append(type_string(typeof(value)))
		data.values.append(value if _numeric(value) or value is bool else null)
	if entry.size() > 0 and entry[0] is int and _numeric(entry[0]):
		data.native_type = entry[0]
	if entry.size() > 1 and (entry[1] is int or entry[1] is float):
		data.native_time = entry[1] if _numeric(entry[1]) else null
	return data


# Only script-declared fields are candidates on objects. In particular a Node's
# built-in name is not a soldier name. Don't invoke getters to discover types.
func _field(key, kind: int, declared: bool) -> void:
	if not (key is String or key is StringName) or _fields.size() >= MAX_FIELDS:
		return
	var field := str(key)
	if field.length() > 48:
		return
	var previous: int = _fields.get(field, 0)
	var flag := 1 << kind
	if previous & flag or (previous == 0 and _identifier.search(field) == null):
		return
	_fields[field] = previous | flag
	_new_fields[field] = "Variant" if declared and kind == TYPE_NIL else type_string(kind)


func _layout(rec: Object) -> Array:
	var script = rec.get_script()
	if _layouts.has(script):
		return _layouts[script]
	var keys := []
	for prop in rec.get_property_list():
		if not (prop.usage & PROPERTY_USAGE_SCRIPT_VARIABLE):
			continue
		var field := str(prop.name)
		_field(field, prop.type, true)
		if LABELS.has(field) or field in STATS:
			keys.append(field)
	_layouts[script] = keys
	return keys


func _text(value) -> String:
	if not (value is String or value is StringName):
		return ""
	var text := str(value)
	if text.length() > 48 or _label.search(text) == null:
		return ""
	var digits := 0
	for i in text.length():
		var c := text.unicode_at(i)
		if c >= 48 and c <= 57:
			digits += 1
			if digits > 4:
				return ""
	return text.strip_edges()


func _value(key, value) -> void:
	if LABELS.has(key):
		var field: String = LABELS[key]
		if field != key and _scratch.has(field):
			return
		if field == "rank" and value is int and value >= 0 and value <= 65535:
			_scratch.rank = value
		else:
			var text := _text(value)
			if not text.is_empty():
				_scratch[field] = text
	elif key in STATS and (value is bool or (value is int and value >= 0 and value <= 2147483647)):
		_scratch[key] = value


func _record(rec, key_id: int, write: Callable) -> void:
	if not rec is Dictionary and (typeof(rec) != TYPE_OBJECT or not is_instance_valid(rec)):
		return
	var rid = rec.get("id")
	if rid == null and not (rec is Dictionary and rec.has("id")):
		rid = key_id
	if not rid is int or rid < 0 or rid > 2147483647 or (key_id >= 0 and rid != key_id):
		return
	var team = rec.get("team")
	if team != null and (not team is int or team < -1 or team > 31):
		return
	_scratch.clear()
	if rec is Dictionary:
		for key in rec:
			if key is String or key is StringName:
				_field(key, typeof(rec[key]), false)
				_value(key, rec[key])
	else:
		for key in _layout(rec):
			_value(key, rec.get(key))
	if not _new_fields.is_empty():
		write.call({"event":"veteran_fields", "epoch":_epoch, "fields":_new_fields})
		_new_fields = {}
	if _scratch.is_empty():
		return
	var identity := Vector2i(team if team != null else -1, rid)
	if _profiles.get(identity) == _scratch:
		return
	_profiles[identity] = _scratch
	var row := {"event":"veteran", "epoch":_epoch, "record":rid}
	if identity.x >= 0:
		row.team = identity.x
	row.merge(_scratch)
	write.call(row)
	_scratch = {}


# Coalesce bursts, but also look for changes made without an AAR append, such
# as awards assigned at match end. Never hold a reference to a game record.
func sample(records, epoch: int, now: int, changed: bool, final: bool, write: Callable) -> void:
	if not (records is Dictionary or records is Array):
		return
	_pending = _pending or changed
	if _epoch != epoch:
		_epoch = epoch
		_profiles.clear()
		_layouts.clear()
		_fields.clear()
	elif not final and now - _last_scan < (ACTIVE_MS if _pending else SCAN_MS):
		return
	_last_scan = now
	_pending = false
	if records is Array:
		for rec in records:
			_record(rec, -1, write)
		return
	for key in records:
		var rid := -1
		if key is int:
			rid = key
		elif key is String and key.length() <= 10 and key.is_valid_int() and str(key.to_int()) == key:
			rid = key.to_int()
		if rid >= 0 and rid <= 2147483647:
			_record(records[key], rid, write)
