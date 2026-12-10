#!/usr/bin/env python3
"""embed-server —— 本地 bge-m3 ONNX 的 OpenAI 兼容 /v1/embeddings（1024 维，CLS 池化 + L2 归一）。
只用 onnxruntime + tokenizers，不依赖 torch。失败一律返回错误，不静默降维。
"""
import json, os, sys, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODEL_DIR = os.environ.get('AIFLEE_EMBED_MODEL_DIR', os.path.join(ROOT, 'models', 'bge-m3', 'onnx'))
PORT = int(os.environ.get('AIFLEE_EMBED_PORT', '8900'))
MAX_LEN = int(os.environ.get('AIFLEE_EMBED_MAXLEN', '1024'))

tok = Tokenizer.from_file(os.path.join(MODEL_DIR, 'tokenizer.json'))
tok.enable_truncation(max_length=MAX_LEN)
tok.enable_padding(pad_id=1, pad_token='<pad>')
sess = ort.InferenceSession(os.path.join(MODEL_DIR, 'model.onnx'), providers=['CPUExecutionProvider'])
INPUTS = {i.name for i in sess.get_inputs()}
LOCK = threading.Lock()


def encode(texts):
    with LOCK:
        encs = tok.encode_batch(texts)
        ids = np.array([e.ids for e in encs], dtype=np.int64)
        mask = np.array([e.attention_mask for e in encs], dtype=np.int64)
        feed = {'input_ids': ids, 'attention_mask': mask}
        if 'token_type_ids' in INPUTS:
            feed['token_type_ids'] = np.zeros_like(ids)
        out = sess.run(None, feed)
    last = out[0] if isinstance(out[0], np.ndarray) and out[0].ndim == 3 else out[1]
    cls = last[:, 0, :]
    norms = np.linalg.norm(cls, axis=1, keepdims=True) + 1e-12
    return (cls / norms).tolist()


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('content-type', 'application/json')
        self.send_header('content-length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith('/health'):
            return self._json(200, {'ok': True, 'model': 'bge-m3-onnx', 'dim': 1024, 'seq': MAX_LEN})
        return self._json(404, {'error': 'not found'})

    def do_POST(self):
        if not self.path.startswith('/v1/embeddings'):
            return self._json(404, {'error': 'not found'})
        try:
            n = int(self.headers.get('content-length', '0'))
            body = json.loads(self.rfile.read(n) or b'{}')
            inp = body.get('input')
            texts = [inp] if isinstance(inp, str) else list(inp or [])
            if not texts:
                return self._json(422, {'error': 'input 必填'})
            vecs = encode(texts)
            data = [{'object': 'embedding', 'index': i, 'embedding': v} for i, v in enumerate(vecs)]
            return self._json(200, {'object': 'list', 'model': body.get('model') or 'bge-m3', 'data': data, 'usage': {'prompt_tokens': 0, 'total_tokens': 0}})
        except Exception as e:
            return self._json(500, {'error': type(e).__name__ + ': ' + str(e)[:200]})


if __name__ == '__main__':
    print(f'[embed-server] model={MODEL_DIR} port={PORT} dim=1024 maxlen={MAX_LEN}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
