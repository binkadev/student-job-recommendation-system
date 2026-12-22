package com.tttn.jobrecommendation.modules.skill.service;

import com.tttn.jobrecommendation.infrastructure.ai.skill.SkillCatalogCanonicalizer;
import com.tttn.jobrecommendation.modules.skill.dto.request.SkillFilterRequest;
import com.tttn.jobrecommendation.modules.skill.entity.Skill;
import com.tttn.jobrecommendation.modules.skill.repository.SkillRepository;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CanonicalSkillSearchServiceTest {
    @Test
    void groupsBeforePaginationAndPrefersCanonicalIdThenLowestAliasId() {
        var repo = mock(SkillRepository.class);
        var catalog = SkillCatalogCanonicalizer.fromJson("""
                {"catalogVersion":"skills-v1","skills":[
                  {"canonical":"nodejs","aliases":["nodejs","node.js"]},
                  {"canonical":"claude","aliases":["claude","claude ai","claude code"]}]}
                """);
        when(repo.findAll()).thenReturn(List.of(
                Skill.builder().id(9L).name("Node.js").normalizedName("node.js").build(),
                Skill.builder().id(12L).name("NodeJS").normalizedName("nodejs").build(),
                Skill.builder().id(10L).name("Claude Code").normalizedName("claude code").build(),
                Skill.builder().id(8L).name("Claude AI").normalizedName("claude ai").build(),
                Skill.builder().id(17L).name("Novel Tool").normalizedName("novel tool").build()
        ));
        var service = new CanonicalSkillSearchService(repo, catalog);
        var request = new SkillFilterRequest();
        request.setSize(1);
        var first = service.search(request);
        assertThat(first.getTotalItems()).isEqualTo(3);
        assertThat(first.getTotalPages()).isEqualTo(3);
        assertThat(first.getItems()).singleElement().satisfies(item -> {
            assertThat(item.canonicalName()).isEqualTo("claude");
            assertThat(item.id()).isEqualTo(8L);
        });
        request.setPage(2);
        assertThat(service.search(request).getItems().getFirst().canonicalName()).isEqualTo("nodejs");
        request.setPage(1);
        request.setKeyword("node.js");
        var alias = service.search(request);
        assertThat(alias.getTotalItems()).isEqualTo(1);
        assertThat(alias.getItems().getFirst().canonicalName()).isEqualTo("nodejs");
        assertThat(alias.getItems().getFirst().id()).isEqualTo(12L);
        request.setKeyword("novel tool");
        assertThat(service.search(request).getItems().getFirst().id()).isEqualTo(17L);
    }

    @Test
    void catalogSkillWithoutDatabaseRowRemainsSelectableByAliasWithoutAnId() {
        var repo = mock(SkillRepository.class);
        when(repo.findAll()).thenReturn(List.of());
        var service = new CanonicalSkillSearchService(repo, SkillCatalogCanonicalizer.fromJson("""
                {"catalogVersion":"skills-v1","skills":[
                  {"canonical":"nodejs","aliases":["nodejs","node.js"]}]}
                """));
        var request = new SkillFilterRequest();
        request.setKeyword("node.js");
        assertThat(service.search(request).getItems()).singleElement().satisfies(item -> {
            assertThat(item.canonicalName()).isEqualTo("nodejs");
            assertThat(item.id()).isNull();
        });
    }
}
