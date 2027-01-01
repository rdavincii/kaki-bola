"""Throwaway: compiles and links the shaders from dump-shaders.ts on the real GPU driver.

Uses only ctypes and the Windows OpenGL driver (a hidden 1x1 window, no browser). The text is
GLSL ES 3.00, accepted by desktop drivers that have ARB_ES3_compatibility.

Usage: python scripts/art/compile-shaders.py <dir with .vert / .frag pairs>
"""
import ctypes as C
import glob
import os
import sys
from ctypes import wintypes as W

user32, gdi32, gl = C.WinDLL('user32'), C.WinDLL('gdi32'), C.WinDLL('opengl32')
user32.CreateWindowExW.restype = W.HWND
user32.CreateWindowExW.argtypes = [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD] + [C.c_int] * 4 + [W.HWND, W.HMENU, W.HINSTANCE, W.LPVOID]
user32.GetDC.restype = W.HDC
user32.GetDC.argtypes = [W.HWND]
gl.wglCreateContext.restype = C.c_void_p
gl.wglCreateContext.argtypes = [W.HDC]
gl.wglMakeCurrent.argtypes = [W.HDC, C.c_void_p]
gl.wglGetProcAddress.restype = C.c_void_p
gl.wglGetProcAddress.argtypes = [C.c_char_p]
gl.glGetString.restype = C.c_char_p


class PFD(C.Structure):
    _fields_ = [('nSize', W.WORD), ('nVersion', W.WORD), ('dwFlags', W.DWORD), ('b', C.c_ubyte * 18), ('pad', C.c_ubyte * 2), ('masks', W.DWORD * 3)]


hwnd = user32.CreateWindowExW(0, 'STATIC', 'kb', 0, 0, 0, 1, 1, None, None, None, None)
dc = user32.GetDC(hwnd)
pfd = PFD()
pfd.nSize, pfd.nVersion, pfd.dwFlags = 40, 1, 0x4 | 0x20 | 0x1
pfd.b[1], pfd.b[15] = 32, 24
gdi32.ChoosePixelFormat.argtypes = [W.HDC, C.POINTER(PFD)]
gdi32.SetPixelFormat.argtypes = [W.HDC, C.c_int, C.POINTER(PFD)]
gdi32.SetPixelFormat(dc, gdi32.ChoosePixelFormat(dc, C.byref(pfd)), C.byref(pfd))
ctx = gl.wglCreateContext(dc)
if not ctx or not gl.wglMakeCurrent(dc, ctx):
    sys.exit('no OpenGL context')
print(gl.glGetString(0x1F01).decode(), '|', gl.glGetString(0x1F02).decode())


def fn(name, res, *args):
    p = gl.wglGetProcAddress(name.encode())
    if not p:
        sys.exit('driver lacks ' + name)
    return C.WINFUNCTYPE(res, *args)(p)


U, I, PI = C.c_uint, C.c_int, C.POINTER(C.c_int)
createShader = fn('glCreateShader', U, U)
shaderSource = fn('glShaderSource', None, U, I, C.POINTER(C.c_char_p), PI)
compileShader = fn('glCompileShader', None, U)
getShaderiv = fn('glGetShaderiv', None, U, U, PI)
shaderLog = fn('glGetShaderInfoLog', None, U, I, PI, C.c_char_p)
createProgram = fn('glCreateProgram', U)
attach = fn('glAttachShader', None, U, U)
link = fn('glLinkProgram', None, U)
getProgramiv = fn('glGetProgramiv', None, U, U, PI)
programLog = fn('glGetProgramInfoLog', None, U, I, PI, C.c_char_p)
bad = 0


def log(get, obj):
    buf = C.create_string_buffer(8192)
    get(obj, 8192, None, buf)
    return buf.value.decode(errors='replace').strip()


def build(path, kind):
    global bad
    s = createShader(kind)
    src = C.c_char_p(open(path, 'rb').read())
    shaderSource(s, 1, C.byref(src), None)
    compileShader(s)
    ok = C.c_int()
    getShaderiv(s, 0x8B81, C.byref(ok))
    text = log(shaderLog, s)
    if not ok.value:
        bad += 1
    if text or not ok.value:
        print('  ', 'FAIL' if not ok.value else 'note', os.path.basename(path), text[:1500])
    return s


for vert in sorted(glob.glob(os.path.join(sys.argv[1], '*.vert'))):
    p = createProgram()
    attach(p, build(vert, 0x8B31))
    attach(p, build(vert[:-5] + '.frag', 0x8B30))
    link(p)
    ok = C.c_int()
    getProgramiv(p, 0x8B82, C.byref(ok))
    text = log(programLog, p)
    bad += 0 if ok.value else 1
    print('ok  ' if ok.value else 'FAIL', os.path.basename(vert)[:-5], text[:800])
print('problems:', bad)
sys.exit(1 if bad else 0)
