"""Phrase matching of the admin voice gate (pure logic, no models needed)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'scripts'))
from voice_gate import phrase_matches, normalize

assert normalize('Montaña, río!') == ['montana', 'rio']
assert phrase_matches('lluvia montaña cobre faro', 'Lluvia, montaña, cobre, faro.')
assert phrase_matches('lluvia montaña cobre faro', 'bueno lluvia montana cobre y faro')      # accents / filler words are fine
assert phrase_matches('luciérnaga tormenta', 'luciernaga tormenta')
assert not phrase_matches("lluvia montaña cobre faro", "lluvia montaña")               # a missing word fails
assert not phrase_matches('lluvia montaña cobre faro', 'faro cobre montaña lluvia')          # order matters
assert not phrase_matches('lluvia montaña cobre faro', 'hola yo soy el dueño')               # the enrollment sentence is not the challenge
assert not phrase_matches('lluvia montaña', '')
assert not phrase_matches('', 'lluvia')
# five-word challenge tolerates ONE missed word, never two; short phrases need every word
assert phrase_matches('lluvia montaña cobre faro nube', 'lluvia montaña faro nube')
assert phrase_matches('lluvia montaña cobre faro nube', 'lluvia xxxx cobre faro nube')
assert not phrase_matches('lluvia montaña cobre faro nube', 'lluvia faro nube')
assert not phrase_matches('lluvia montaña cobre faro nube', 'hola yo soy el dueño de todo')
print('PASS: voice gate phrase matching')
