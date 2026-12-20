@actor-aware-fixtures
Feature: Actor-aware fixture scenarios seed coherent, attributable state

  Background:
    Given a fixture scenario where user "alice" is a member of organization "acme"
    And fixture organization "acme" owns repository "widgets" with branch "feature/login"
    And fixture user "alice" opened issue "Login fails" in "acme/widgets"
    And fixture user "alice" opened pull request "Fix login" from "feature/login" in "acme/widgets"
    And a simulator seeded from the fixture scenario

  Scenario: The fixture actor is the authenticated user
    When the client requests GraphQL viewer as fixture actor "alice"
    Then the GraphQL viewer login is "alice"
    And REST "/user" as fixture actor "alice" returns login "alice"

  Scenario: Anonymous requests are not authenticated
    When the client requests REST "/user" as the anonymous fixture actor
    Then the fixture response status is 401

  Scenario: Issues and pull requests share the repository number sequence
    Then REST issue 1 in "acme/widgets" has title "Login fails" and author "alice"
    And REST pull request 2 in "acme/widgets" has title "Fix login" and author "alice"

  Scenario: Pull request refs resolve to the seeded branches
    Then REST pull request 2 in "acme/widgets" has head ref "feature/login"
    And the head SHA of fixture pull request 2 equals the SHA of REST ref "heads/feature/login"
    And the base SHA of fixture pull request 2 equals the SHA of GraphQL ref "refs/heads/main"

  Scenario: Fixture-built repositories accept writes through the shared action
    When the client PATCHes repository "acme/widgets" with description "Seeded by scenario"
    Then GraphQL repository "acme/widgets" has description "Seeded by scenario"
