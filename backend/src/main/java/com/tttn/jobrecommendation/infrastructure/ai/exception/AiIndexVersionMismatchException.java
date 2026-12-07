package com.tttn.jobrecommendation.infrastructure.ai.exception;

public class AiIndexVersionMismatchException extends RuntimeException {

    public AiIndexVersionMismatchException() {
        super("AI job index version mismatch");
    }
}
