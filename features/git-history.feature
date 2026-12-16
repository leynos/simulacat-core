Feature: Repository push history
  Scenario: A push changes the event validator while preserving existing blobs
    Given a repository with a staged commit
    When the next commit is published
    Then the previous validator returns one push
    And the new validator returns an unchanged page
    And the original blob remains readable
