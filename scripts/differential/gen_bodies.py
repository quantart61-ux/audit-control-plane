import random, sys, json
rng = random.Random(int(sys.argv[1])); N = int(sys.argv[2]); NOMUT = len(sys.argv) > 3
atoms = ['0','-0','1','-1','01','1.','1.5','-0.0','1e308','1e309','-1e999','5e-324','1e-400','1E+2','9007199254740993',
 '9223372036854775807','9223372036854775808','-9223372036854775808','-9223372036854775809','99999999999999999999999',
 'true','false','null','NaN','Infinity','-Infinity','nan','+1','.5','"s"','"NaN"','"\\u0061"','"\\ud800"','"\\uD83D\\uDE00"',
 '"é"','"\\n"','"\\x"','"\u0001"','"\\/"', '"\u007f"', '"😀"', '"\\u00"']
keys = ['"a"','"b"','"\\u0061"','"$nf"','"$x"','"entry_hash"','"é"','""']
def val(d):
    r = rng.random()
    if d > 3 or r < 0.45: return rng.choice(atoms)
    if r < 0.55: return '{"$nf":' + rng.choice(['"NaN"','"+Inf"','"-Inf"','"nan"','1','"NaN","b":1']) + '}'
    if r < 0.75: return '[' + ','.join(val(d+1) for _ in range(rng.randint(0,3))) + ']'
    return obj(d+1)
def obj(d):
    return '{' + ','.join(rng.choice(keys)+':'+val(d) for _ in range(rng.randint(0,4))) + '}'
def mutate(s):
    b = bytearray(s.encode('utf-8'))
    r = rng.random()
    if NOMUT: pass
    elif r < 0.15 and b: b[rng.randrange(len(b))] = rng.randrange(256)
    elif r < 0.25 and b: del b[rng.randrange(len(b))]
    elif r < 0.32: b.insert(rng.randrange(len(b)+1), rng.choice(b' ,:{}[]"\\'))
    elif r < 0.36: b += rng.choice([b' ', b'x', b'}', b'\t'])
    return bytes(b)
seen = set()
for _ in range(N):
    s = obj(0) if rng.random() < 0.9 else val(0)
    x = mutate(s)
    if x in seen: continue
    seen.add(x); print(x.hex())
