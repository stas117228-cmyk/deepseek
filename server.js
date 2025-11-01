const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

// Статические файлы
app.use(express.static(path.join(__dirname, 'public')));

// Игровые данные
const rooms = new Map();
const players = new Map();

// Список вопросов
const questions = [
    "Назовите город",
    "Назовите животное", 
    "Назовите профессию",
    "Назовите фрукт",
    "Назовите страну",
    "Назовите фильм",
    "Назовите книгу",
    "Назовите музыкальный инструмент",
    "Назовите вид спорта",
    "Назовите напиток",
    "Назовите цвет",
    "Назовите блюдо",
    "Назовите растение",
    "Назовите знаменитость",
    "Назовите транспорт"
];

// Генерация кода комнаты
function generateRoomCode() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

// Подсчет очков за ответ
function calculateScore(answer) {
    return answer.replace(/\\s/g, '').length;
}

io.on('connection', (socket) => {
    console.log('Пользователь подключился:', socket.id);

    // Создание комнаты
    socket.on('createRoom', (playerName) => {
        const roomCode = generateRoomCode();
        const room = {
            code: roomCode,
            players: new Map(),
            gameState: 'waiting',
            currentRound: 0,
            totalRounds: 10,
            currentQuestion: '',
            answers: new Map(),
            scores: new Map()
        };

        // Добавляем игрока
        const player = {
            id: socket.id,
            name: playerName,
            room: roomCode,
            isReady: false
        };

        room.players.set(socket.id, player);
        room.scores.set(socket.id, 0);
        rooms.set(roomCode, room);
        players.set(socket.id, player);

        socket.join(roomCode);
        socket.emit('roomCreated', roomCode);
        io.to(roomCode).emit('playersUpdate', Array.from(room.players.values()));
    });

    // Присоединение к комнате
    socket.on('joinRoom', (data) => {
        const { roomCode, playerName } = data;
        const room = rooms.get(roomCode);

        if (!room) {
            socket.emit('error', 'Комната не найдена');
            return;
        }

        if (room.players.size >= 6) {
            socket.emit('error', 'Комната заполнена');
            return;
        }

        if (room.gameState !== 'waiting') {
            socket.emit('error', 'Игра уже началась');
            return;
        }

        // Добавляем игрока
        const player = {
            id: socket.id,
            name: playerName,
            room: roomCode,
            isReady: false
        };

        room.players.set(socket.id, player);
        room.scores.set(socket.id, 0);
        players.set(socket.id, player);

        socket.join(roomCode);
        socket.emit('roomJoined', roomCode);
        io.to(roomCode).emit('playersUpdate', Array.from(room.players.values()));
    });

    // Начало игры
    socket.on('startGame', () => {
        const player = players.get(socket.id);
        if (!player) return;

        const room = rooms.get(player.room);
        if (!room || room.players.size < 3) return;

        room.gameState = 'playing';
        room.currentRound = 1;
        startRound(room);
    });

    // Отправка ответа
    socket.on('submitAnswer', (answer) => {
        const player = players.get(socket.id);
        if (!player) return;

        const room = rooms.get(player.room);
        if (!room || room.gameState !== 'playing') return;

        room.answers.set(socket.id, {
            playerId: socket.id,
            playerName: player.name,
            answer: answer,
            score: calculateScore(answer)
        });

        // Добавляем очки
        room.scores.set(socket.id, room.scores.get(socket.id) + calculateScore(answer));

        // Уведомляем всех о новом ответе
        io.to(room.code).emit('answerReceived', {
            playerName: player.name,
            answersCount: room.answers.size
        });

        // Проверяем, все ли ответили
        if (room.answers.size === room.players.size) {
            setTimeout(() => {
                endRound(room);
            }, 2000);
        }
    });

    // Следующий раунд
    socket.on('nextRound', () => {
        const player = players.get(socket.id);
        if (!player) return;

        const room = rooms.get(player.room);
        if (!room) return;

        room.currentRound++;
        
        if (room.currentRound > room.totalRounds) {
            endGame(room);
        } else {
            startRound(room);
        }
    });

    // Сообщения в чате
    socket.on('sendMessage', (message) => {
        const player = players.get(socket.id);
        if (!player) return;

        io.to(player.room).emit('newMessage', {
            player: player.name,
            message: message,
            timestamp: new Date().toLocaleTimeString()
        });
    });

    // Отключение игрока
    socket.on('disconnect', () => {
        const player = players.get(socket.id);
        if (player) {
            const room = rooms.get(player.room);
            if (room) {
                room.players.delete(socket.id);
                room.scores.delete(socket.id);
                
                if (room.players.size === 0) {
                    rooms.delete(room.code);
                } else {
                    io.to(room.code).emit('playersUpdate', Array.from(room.players.values()));
                }
            }
            players.delete(socket.id);
        }
        console.log('Пользователь отключился:', socket.id);
    });

    // Функция начала раунда
    function startRound(room) {
        room.answers.clear();
        room.currentQuestion = questions[Math.floor(Math.random() * questions.length)];
        
        io.to(room.code).emit('roundStarted', {
            round: room.currentRound,
            question: room.currentQuestion,
            totalRounds: room.totalRounds
        });

        // Таймер на 30 секунд
        let timeLeft = 30;
        const timer = setInterval(() => {
            io.to(room.code).emit('timerUpdate', timeLeft);
            timeLeft--;

            if (timeLeft < 0) {
                clearInterval(timer);
                if (room.answers.size > 0) {
                    endRound(room);
                } else {
                    // Если никто не ответил, начинаем следующий раунд
                    room.currentRound++;
                    if (room.currentRound > room.totalRounds) {
                        endGame(room);
                    } else {
                        startRound(room);
                    }
                }
            }
        }, 1000);
    }

    // Функция окончания раунда
    function endRound(room) {
        const answers = Array.from(room.answers.values())
            .sort((a, b) => b.score - a.score);

        io.to(room.code).emit('roundEnded', {
            answers: answers,
            scores: Array.from(room.players.values()).map(player => ({
                playerName: player.name,
                score: room.scores.get(player.id)
            })).sort((a, b) => b.score - a.score)
        });
    }

    // Функция окончания игры
    function endGame(room) {
        const finalScores = Array.from(room.players.values())
            .map(player => ({
                playerName: player.name,
                score: room.scores.get(player.id)
            }))
            .sort((a, b) => b.score - a.score);

        const winner = finalScores[0];

        io.to(room.code).emit('gameEnded', {
            scores: finalScores,
            winner: winner
        });

        // Сбрасываем комнату для новой игры
        room.gameState = 'waiting';
        room.currentRound = 0;
        room.answers.clear();
        room.scores.clear();
        room.players.forEach(player => {
            room.scores.set(player.id, 0);
        });
    }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(\Сервер запущен на порту \\);
    console.log('Откройте http://localhost:3000 в браузере');
});
