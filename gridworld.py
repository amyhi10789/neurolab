"""The two NeuroLab gridworlds, for running the code from the "PyTorch code" panel on your own computer.

    import gridworld
    env = gridworld.make("traps")      # or "gridworld"
    state = env.reset()                # a random starting square, numbered 0..24 (row * 5 + column)
    state, reward, done = env.step(3)  # moves: 0 up, 1 down, 2 left, 3 right

Same rules as the page: reaching the star gives +1, a trap gives -1, every other move costs 0.02,
walls stop the robot, and a game ends after 30 moves.
"""
import random

SIZE = 5
MAX_STEPS = 30
MOVES = [(-1, 0), (1, 0), (0, -1), (0, 1)]     # up, down, left, right
GOAL = (4, 4)
TRAPS = {'gridworld': set(), 'traps': {(1, 1), (1, 3), (2, 2), (3, 1), (3, 3)}}


class Gridworld:
    def __init__(self, traps):
        self.traps = traps
        self.starts = [(r, c) for r in range(SIZE) for c in range(SIZE) if (r, c) != GOAL and (r, c) not in traps]

    def reset(self):
        self.position = random.choice(self.starts)
        self.steps = 0
        return self.position[0] * SIZE + self.position[1]

    def step(self, move):
        dr, dc = MOVES[move]
        row = min(SIZE - 1, max(0, self.position[0] + dr))
        column = min(SIZE - 1, max(0, self.position[1] + dc))
        self.position = (row, column)
        self.steps += 1
        state = row * SIZE + column
        if self.position == GOAL:
            return state, 1.0, True
        if self.position in self.traps:
            return state, -1.0, True
        return state, -0.02, self.steps >= MAX_STEPS


def make(name):
    return Gridworld(TRAPS[name])