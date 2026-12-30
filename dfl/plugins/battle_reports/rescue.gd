extends RefCounted

# Soldier exposes an action, not a completion receipt. Neither rescue_holder
# (also seen alongside drag state) nor the hand-up pose proves who healed whom.
# Only carry an advancing, directed heal across one short poll boundary.
const MAX_GAP_S := 0.75

var _previous := {}
var _current := {}
var _targets := {}
var _last_poll := -1
var _last_sim = null


# Index only active object links. Resolve both observation serials after the
# scan: heal_target can appear later in the soldier list, or not at all.
func sample(u, info: Dictionary, _poll: int, _sim) -> void:
	if info.dead:
		return
	if info.downed:
		# The patient can still point to another helper after our original
		# helper has cleared its target. Do not ignore that contradiction.
		var prior = _previous.get(u.get_instance_id())
		if prior != null and prior.advancing:
			var by = u.get("being_healed")
			if typeof(by) == TYPE_OBJECT and (not is_instance_valid(by) or by.get_instance_id() != prior.helper):
				prior.advancing = false
	var target = u.get("heal_target")
	if typeof(target) != TYPE_OBJECT or not is_instance_valid(target) or target == u:
		return
	var key: int = target.get_instance_id()
	_targets[info.unit] = key
	if _current.has(key):
		_current[key] = null # Never pick the first or last of competing actions.
		return
	var receiving = target.get("being_healed")
	var active: bool = receiving is bool and receiving
	if typeof(receiving) == TYPE_OBJECT:
		if not is_instance_valid(receiving) or receiving != u:
			_current[key] = null
			return
		active = true
	var progress = u.get("heal_progress")
	if not active or not (progress is int or progress is float) or not is_finite(progress) or progress < 0:
		progress = null
	_current[key] = {"helper":u.get_instance_id(), "source":info.unit, "progress":progress,
		"victim":0, "advancing":false}


func _present(info, poll: int) -> bool:
	return info != null and info.seen == poll and info.crew == null and not info.dead and info.team >= 0


func finish_poll(units: Dictionary, casualties: Dictionary, poll: int, sim, actor: Callable) -> void:
	# Discard evidence on missing samples, paused/rewound clocks and stalls.
	if poll != _last_poll + 1 or sim == null or _last_sim == null or sim <= _last_sim or sim - _last_sim > MAX_GAP_S:
		_previous.clear()
	for key in _current:
		var link = _current[key]
		if link == null or link.progress == null:
			continue
		var patient = units.get(key)
		var helper = units.get(link.helper)
		if not _present(patient, poll) or not patient.downed or not _present(helper, poll) or helper.downed or helper.team != patient.team:
			continue
		link.victim = patient.unit
		var prior = _previous.get(key)
		# since changes on a new body, journal epoch or seat assignment.
		if prior != null and prior.victim == patient.unit and prior.source == helper.unit and patient.since < poll and helper.since < poll:
			link.advancing = link.progress > prior.progress
	if not casualties.is_empty():
		for key in _previous:
			var prior = _previous[key]
			if prior == null or not prior.advancing:
				continue
			var row = casualties.get(prior.victim)
			if row == null or row.event != "soldier_recovered":
				continue
			var helper = units.get(prior.helper)
			var patient = units.get(key)
			if not _present(helper, poll) or helper.downed or helper.unit != prior.source or helper.since >= poll:
				continue
			if not _present(patient, poll) or patient.downed or patient.unit != prior.victim or patient.since >= poll:
				continue
			# Completion can clear both references. A different target or a
			# different helper, however, invalidates the previous observation.
			if _targets.get(helper.unit, key) != key:
				continue
			var current = _current.get(key)
			if _current.has(key) and (current == null or current.source != helper.unit):
				continue
			row.rescuer = actor.call(helper)
			row.rescue_basis = "observed"
	var scratch := _previous
	_previous = _current
	_current = scratch
	_current.clear()
	_targets.clear()
	_last_poll = poll
	_last_sim = sim
