"""
DAB-AE model architecture (TensorFlow / Keras)
----------------------------------------------
A trainable realisation of the four-stage pipeline from the paper:

  1. Quantum Cognitive Layer  - learns amplitude & phase per feature, forms a
                                complex-style [real, imag] embedding (Eq.1) and
                                a pairwise coupling summary (entanglement, Eq.2)
  2. Dual Attention           - a temporal (sequence) attention head and a
                                spatial (feature-graph) self-attention head,
                                fused by a learned gate alpha (Eq.3-7)
  3. Fusion Layer             - concatenate + dense ReLU (Eq.8-9)
  4. Output                   - softmax over {normal, 4 attack types}; a scalar
                                anomaly score S is derived as 1 - P(normal)

Unlike the JS engine (fixed weights), every weight here is LEARNED by gradient
descent on labeled data.
"""
import numpy as np
import tensorflow as tf
import keras
from tensorflow.keras import layers, Model

N_FEATURES = 8
N_CLASSES = 5
EMBED_DIM = 16


@keras.saving.register_keras_serializable(package="dabae")
class QuantumCognitiveLayer(layers.Layer):
    """Encodes each scalar feature into a learned (amplitude, phase) pair and
    projects to a real/imag embedding, approximating W = A * e^{jP} * F (Eq.1).
    Also emits an entanglement-style coupling vector (pairwise cosine sim)."""

    def __init__(self, embed_dim=EMBED_DIM, **kw):
        super().__init__(**kw)
        self.embed_dim = embed_dim

    def build(self, input_shape):
        f = int(input_shape[-1])
        self.amp_w = self.add_weight(name="amp_w", shape=(f, self.embed_dim), initializer="glorot_uniform", trainable=True)
        self.phase_w = self.add_weight(name="phase_w", shape=(f, self.embed_dim), initializer="glorot_uniform", trainable=True)
        self.amp_b = self.add_weight(name="amp_b", shape=(self.embed_dim,), initializer="zeros", trainable=True)
        self.phase_b = self.add_weight(name="phase_b", shape=(self.embed_dim,), initializer="zeros", trainable=True)

    def call(self, x):
        # x: (batch, f)
        amp = tf.nn.softplus(tf.matmul(x, self.amp_w) + self.amp_b)      # amplitude >= 0
        phase = tf.matmul(x, self.phase_w) + self.phase_b               # phase (radians)
        real = amp * tf.cos(phase)                                       # (batch, embed)
        imag = amp * tf.sin(phase)
        embed = tf.concat([real, imag], axis=-1)                         # (batch, 2*embed)
        # entanglement summary: normalised self-interaction energy
        energy = tf.reduce_mean(real * real + imag * imag, axis=-1, keepdims=True)
        return embed, energy

    def get_config(self):
        c = super().get_config(); c.update(embed_dim=self.embed_dim); return c


@keras.saving.register_keras_serializable(package="dabae")
class DualAttention(layers.Layer):
    """Temporal + spatial attention heads over the feature embedding, fused by a
    learned scalar gate alpha (Eq.7)."""

    def __init__(self, dim=32, **kw):
        super().__init__(**kw)
        self.dim = dim

    def build(self, input_shape):
        d = int(input_shape[-1])
        self.temporal = layers.Dense(self.dim, activation="tanh", name="temporal_head")
        self.spatial_q = layers.Dense(self.dim, name="spatial_q")
        self.spatial_k = layers.Dense(self.dim, name="spatial_k")
        self.spatial_v = layers.Dense(self.dim, name="spatial_v")
        self.alpha = self.add_weight(name="alpha", shape=(), initializer=tf.keras.initializers.Constant(0.5), trainable=True)

    def call(self, x):
        # temporal branch (evolution-style non-linear projection)
        temporal = self.temporal(x)                                    # (batch, dim)
        # spatial self-attention over the embedding treated as a length-1 seq
        q = self.spatial_q(x); k = self.spatial_k(x); v = self.spatial_v(x)
        scores = tf.reduce_sum(q * k, axis=-1, keepdims=True) / tf.math.sqrt(float(self.dim))
        att = tf.nn.sigmoid(scores) * v                                # gated spatial signal
        a = tf.clip_by_value(self.alpha, 0.0, 1.0)
        return a * temporal + (1.0 - a) * att

    def get_config(self):
        c = super().get_config(); c.update(dim=self.dim); return c


def build_dabae(n_features=N_FEATURES, n_classes=N_CLASSES):
    inp = layers.Input(shape=(n_features,), name="features")
    embed, energy = QuantumCognitiveLayer(name="quantum_cognitive")(inp)
    x = layers.Concatenate(name="embed_plus_energy")([embed, energy])
    x = DualAttention(dim=32, name="dual_attention")(x)
    # Fusion layer (Eq.8-9): concat context + dense ReLU
    x = layers.Concatenate(name="fusion_concat")([x, embed])
    x = layers.Dense(128, activation="relu", name="fusion_dense")(x)
    x = layers.Dropout(0.25)(x)
    x = layers.Dense(64, activation="relu")(x)
    out = layers.Dense(n_classes, activation="softmax", name="class_probs")(x)
    model = Model(inp, out, name="DAB_AE")
    return model


if __name__ == "__main__":
    m = build_dabae()
    m.summary()
