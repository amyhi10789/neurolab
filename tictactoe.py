"""NeuroLab tic-tac-toe, for running the code from the "PyTorch code" panel on your own computer.

    import tictactoe
    env = tictactoe.make("tictactoe")
    state = env.reset()               # 9 numbers, one per square: 1 = the robot (X), -1 = the computer (O), 0 = empty
    env.taken()                       # which squares are already used (the robot may not play there)
    state, reward, done = env.step(4) # the robot plays square 4 (0 to 8, left to right, top to bottom)

The computer takes a winning move when it sees one and otherwise plays a random square. Sometimes the
computer goes first. Winning gives +1, losing -1 and a draw 0.
"""
import random

LINES = [(0, 1, 2), (3, 4, 5), (6, 7, 8), (0, 3, 6), (1, 4, 7), (2, 5, 8), (0, 4, 8), (2, 4, 6)]


def winner(board):
    for a, b, c in LINES:
        if board[a] and board[a] == board[b] == board[c]:
            return board[a]
    return 0


class TicTacToe:
    def _computer_move(self):
        empty = [i for i, v in enumerate(self.board) if v == 0]
        for cell in empty:                          # take a win if there is one
            self.board[cell] = -1
            if winner(self.board) == -1:
                return
            self.board[cell] = 0
        self.board[random.choice(empty)] = -1

    def reset(self):
        self.board = [0] * 9
        if random.random() < 0.5:
            self._computer_move()
        return [float(v) for v in self.board]

    def taken(self):
        return [v != 0 for v in self.board]

    def step(self, move):
        self.board[move] = 1
        if winner(self.board) == 1:
            return [float(v) for v in self.board], 1.0, True
        if 0 not in self.board:
            return [float(v) for v in self.board], 0.0, True
        self._computer_move()
        state = [float(v) for v in self.board]
        if winner(self.board) == -1:
            return state, -1.0, True
        return state, 0.0, 0 not in self.board


def make(name="tictactoe"):
    return TicTacToe()